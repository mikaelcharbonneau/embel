-- Admin area, first page: Inspiration (docs/admin.md).
--
-- 1. Admin accounts: fluid_private.app_admins lists the accounts that may use
--    /admin. Nobody is an admin until a row is added by hand.
-- 2. Catalog edits: the Inspiration catalog rows stay immutable. What an admin
--    changes (hidden, position, name, description, tags) is kept beside them in
--    fluid_private.inspiration_catalog_edits and applied when the gallery is read.
-- 3. Uploads: an admin can add a catalog row for images kept in the private
--    'embel-inspiration' Storage bucket, which only the server reads and writes.
--
-- Additive: apply after the matching web release. No existing function changes.
begin;

create table fluid_private.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default clock_timestamp()
);
alter table fluid_private.app_admins enable row level security;
revoke all on fluid_private.app_admins from public, anon, authenticated, service_role;

create function fluid_private.is_app_admin() returns boolean
  language sql stable security definer set search_path to ''
  as $$ select exists(select 1 from fluid_private.app_admins a where a.user_id=(select auth.uid())) $$;
revoke all on function fluid_private.is_app_admin() from public, anon, authenticated, service_role;

create function public.get_admin_access() returns boolean
  language plpgsql stable security definer set search_path to ''
  as $$
begin
 if auth.uid() is null then raise exception 'authentication_required' using errcode='28000'; end if;
 return fluid_private.is_app_admin();
end $$;
revoke all on function public.get_admin_access() from public, anon, service_role;
grant execute on function public.get_admin_access() to authenticated;

create table fluid_private.inspiration_catalog_edits (
  reference_id uuid primary key references fluid_private.inspiration_catalog(id),
  hidden boolean not null default false,
  rank double precision,
  overrides jsonb not null default '{}'::jsonb,
  uploaded boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid,
  constraint inspiration_catalog_edits_overrides_check check (jsonb_typeof(overrides)='object'),
  constraint inspiration_catalog_edits_rank_check check (rank is null or (rank > '-Infinity'::double precision and rank < 'Infinity'::double precision))
);
alter table fluid_private.inspiration_catalog_edits enable row level security;
revoke all on fluid_private.inspiration_catalog_edits from public, anon, authenticated, service_role;

-- What every signed-in reader needs to show the gallery as edited: the changed
-- entries, and the descriptors of uploaded ones (the app ships the others).
create function fluid_private.inspiration_catalog_state() returns jsonb
  language sql stable security definer set search_path to ''
  as $$
 select jsonb_build_object(
  'edits',coalesce((select jsonb_agg(jsonb_build_object('referenceId',e.reference_id,'hidden',e.hidden,'rank',e.rank,'overrides',e.overrides) order by e.reference_id)
   from fluid_private.inspiration_catalog_edits e where e.hidden or e.rank is not null or e.overrides<>'{}'::jsonb),'[]'::jsonb),
  'added',coalesce((select jsonb_agg(c.descriptor order by e.updated_at,e.reference_id)
   from fluid_private.inspiration_catalog_edits e join fluid_private.inspiration_catalog c on c.id=e.reference_id where e.uploaded),'[]'::jsonb))
$$;
revoke all on function fluid_private.inspiration_catalog_state() from public, anon, authenticated, service_role;

create function public.get_inspiration_catalog_edits() returns jsonb
  language plpgsql stable security definer set search_path to ''
  as $$
begin
 if auth.uid() is null then raise exception 'authentication_required' using errcode='28000'; end if;
 return fluid_private.inspiration_catalog_state();
end $$;
revoke all on function public.get_inspiration_catalog_edits() from public, anon, service_role;
grant execute on function public.get_inspiration_catalog_edits() to authenticated;

-- A hidden entry cannot be liked. The row lock orders this check against an
-- admin hiding the entry at the same moment (admin_set_inspiration_edit).
create function fluid_private.guard_hidden_inspiration_choice() returns trigger
  language plpgsql security definer set search_path to ''
  as $$
begin
 if not (new.ensemble or cardinality(new.elements)>0) then return new; end if;
 perform 1 from fluid_private.inspiration_catalog where id=new.reference_id for share;
 if exists(select 1 from fluid_private.inspiration_catalog_edits e where e.reference_id=new.reference_id and e.hidden) then
  raise exception 'design_not_found' using errcode='P0002';
 end if;
 return new;
end $$;
revoke all on function fluid_private.guard_hidden_inspiration_choice() from public, anon, authenticated, service_role;
create trigger hidden_inspiration_choice before insert or update on public.project_inspiration_choices
  for each row execute function fluid_private.guard_hidden_inspiration_choice();

-- Hide or show an entry, move it, or change its displayed text. Only the keys
-- present in p_edit change. Hiding clears the likes saved on the entry and
-- advances each affected project's selection revision, as earlier removals did;
-- deleted projects keep their frozen records.
create function public.admin_set_inspiration_edit(p_reference_id uuid, p_edit jsonb) returns jsonb
  language plpgsql security definer set search_path to ''
  as $$
declare v_admin uuid:=auth.uid(); v_was_hidden boolean; v_hidden boolean;
begin
 if v_admin is null then raise exception 'authentication_required' using errcode='28000'; end if;
 if not fluid_private.is_app_admin() then raise exception 'admin_required' using errcode='42501'; end if;
 if jsonb_typeof(p_edit) is distinct from 'object' or p_edit-array['hidden','rank','overrides']<>'{}'::jsonb
  or (p_edit ? 'hidden' and jsonb_typeof(p_edit->'hidden') is distinct from 'boolean')
  or (p_edit ? 'rank' and jsonb_typeof(p_edit->'rank') not in('number','null'))
  or (p_edit ? 'overrides' and (jsonb_typeof(p_edit->'overrides') is distinct from 'object' or pg_column_size(p_edit->'overrides')>16384)) then
  raise exception 'invalid_inspiration_edit' using errcode='22023';
 end if;
 perform 1 from fluid_private.inspiration_catalog where id=p_reference_id for update;
 if not found then raise exception 'design_not_found' using errcode='P0002'; end if;
 select e.hidden into v_was_hidden from fluid_private.inspiration_catalog_edits e where e.reference_id=p_reference_id;
 insert into fluid_private.inspiration_catalog_edits(reference_id,hidden,rank,overrides,updated_by)
  values(p_reference_id,coalesce((p_edit->>'hidden')::boolean,false),(p_edit->>'rank')::double precision,coalesce(p_edit->'overrides','{}'::jsonb),v_admin)
  on conflict(reference_id) do update set
   hidden=case when p_edit ? 'hidden' then excluded.hidden else fluid_private.inspiration_catalog_edits.hidden end,
   rank=case when p_edit ? 'rank' then excluded.rank else fluid_private.inspiration_catalog_edits.rank end,
   overrides=case when p_edit ? 'overrides' then excluded.overrides else fluid_private.inspiration_catalog_edits.overrides end,
   updated_at=clock_timestamp(),updated_by=v_admin
  returning hidden into v_hidden;
 if v_hidden and not coalesce(v_was_hidden,false) then
  with removed as (
   delete from public.project_inspiration_choices c using public.projects p
   where c.reference_id=p_reference_id and p.id=c.project_id and p.owner_id=c.owner_id
    and p.deleted_at is null and p.deletion_requested_at is null
   returning c.project_id,c.owner_id
  )
  update public.project_inspiration_heads h set revision=h.revision+1
   from (select distinct project_id,owner_id from removed) r
   where h.project_id=r.project_id and h.owner_id=r.owner_id;
 end if;
 return fluid_private.inspiration_catalog_state();
end $$;
revoke all on function public.admin_set_inspiration_edit(uuid, jsonb) from public, anon, service_role;
grant execute on function public.admin_set_inspiration_edit(uuid, jsonb) to authenticated;

-- Add an uploaded entry: one immutable catalog row, like the shipped ones, plus
-- its edit row that marks it as uploaded and places it in the gallery.
create function public.admin_add_inspiration_reference(p_descriptor jsonb, p_rank double precision) returns jsonb
  language plpgsql security definer set search_path to ''
  as $$
declare v_admin uuid:=auth.uid(); v_id uuid; v_elements text[];
begin
 if v_admin is null then raise exception 'authentication_required' using errcode='28000'; end if;
 if not fluid_private.is_app_admin() then raise exception 'admin_required' using errcode='42501'; end if;
 if jsonb_typeof(p_descriptor) is distinct from 'object' or pg_column_size(p_descriptor)>32768
  or jsonb_typeof(p_descriptor->'id') is distinct from 'string' or jsonb_typeof(p_descriptor->'brand') is distinct from 'string'
  or p_descriptor->>'kind' not in('identity','logo')
  or jsonb_typeof(p_descriptor->'elements') is distinct from 'array' or jsonb_array_length(p_descriptor->'elements')=0
  or jsonb_typeof(p_descriptor->'parts') is distinct from 'array' or jsonb_array_length(p_descriptor->'parts') not between 1 and 5
  or p_rank is null or p_rank in('Infinity'::double precision,'-Infinity'::double precision,'NaN'::double precision) then
  raise exception 'invalid_inspiration_reference' using errcode='22023';
 end if;
 v_id:=(p_descriptor->>'id')::uuid;
 v_elements:=fluid_private.reference_elements(p_descriptor->'elements');
 if to_jsonb(v_elements) is distinct from p_descriptor->'elements' then raise exception 'invalid_inspiration_reference' using errcode='22023'; end if;
 if (select count(*) from fluid_private.inspiration_catalog_edits where uploaded)>=500 then raise exception 'inspiration_upload_limit' using errcode='22023'; end if;
 insert into fluid_private.inspiration_catalog(id,catalog_version,descriptor,relevant_elements) values(v_id,'2026-10-13.1',p_descriptor,v_elements);
 insert into fluid_private.inspiration_catalog_edits(reference_id,rank,uploaded,updated_by) values(v_id,p_rank,true,v_admin);
 return fluid_private.inspiration_catalog_state();
end $$;
revoke all on function public.admin_add_inspiration_reference(jsonb, double precision) from public, anon, service_role;
grant execute on function public.admin_add_inspiration_reference(jsonb, double precision) to authenticated;

-- Uploaded Inspiration images. Private: no Storage policy names this bucket, so
-- only the server's secret key reads and writes it; the app serves the images.
insert into storage.buckets (id, name, public, file_size_limit)
values ('embel-inspiration', 'embel-inspiration', false, 8388608)
on conflict (id) do nothing;

commit;
