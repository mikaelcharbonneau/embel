-- Workspaces, part 6: moving a brand to another workspace (docs/workspaces.md).
--
-- The owner of a brand's workspace can move the brand to another workspace they belong to.
-- A move is a resumable job, like deleting an account (docs/account-deletion.md):
--
--   1. request (public.request_brand_move, with the person's login): the caller owns the
--      brand's workspace and belongs to the target; the brand is not in the trash, no step of
--      it is running, it shares no copied names with another brand. A move record is opened.
--      While it copies, no new step can start on the brand (a trigger on generation_runs).
--   2. copy (server, Storage API with the secret key): every file under
--      <source>/<brand>/... and the brand's attached Home files <source>/home/<file>/... to the
--      same path under <target>/. public.brand_move_pending_copies lists what is still to copy.
--   3. re-key (public.brand_move_rekey, one transaction): the brand and every row tied to it
--      get owner_id = target; asset_versions.storage_path and every occurrence of the source
--      workspace's id inside the brand's jsonb (receipts that carry "ownerId" or a path) are
--      rewritten the same way. Generation runs and their outputs move with the brand, so it
--      keeps its results (lead's decision, December 2); credit entries, the actual charges,
--      stay with the old workspace. Nothing is charged or refunded.
--      Before the re-key commits the brand is untouched in its old workspace; if the brand
--      changed in a way that forbids the move (deleted, a step started, the person lost
--      access, a key already used in the target), the move turns to "cancelling".
--   4. clean-up (server): the old files are deleted (a file still missing at the new path is
--      copied first), then public.brand_move_finish closes the move. A cancelled move deletes
--      its copies instead. Every step can be repeated; the daily clean-up job resumes moves
--      left unfinished (public.brand_moves_pending).
--
-- How the re-key can change rows that are otherwise immutable:
--   - Foreign keys between the brand's tables include owner_id (e.g. assets (id, project_id,
--     owner_id)). Each one becomes DEFERRABLE INITIALLY IMMEDIATE: outside a move nothing
--     changes (still checked at the end of every statement); the re-key defers them, updates
--     every table, and SET CONSTRAINTS ALL IMMEDIATE checks them all before it returns.
--   - History and lifecycle triggers refuse UPDATE. Each such row trigger on a brand table
--     gets its UPDATE event split into "<name>_on_update" with a WHEN condition: it still fires
--     for every UPDATE except inside the re-key's own transaction (a row in
--     fluid_private.brand_move_transactions keyed by that transaction's id), and then only for
--     a row of the brand being moved whose owner_id changes from the move's source to its
--     target. Only the re-key writes that table. Trigger function bodies are unchanged. The
--     migration fails if a brand table has an UPDATE row trigger with an unreviewed function.
--
-- Rollback: drop the trigger brand_move_blocks_new_runs and the functions and two tables
-- created below; recreate each split trigger from its previous pg_get_triggerdef (drop
-- "<name>_on_update" and add UPDATE back to "<name>", or drop the WHEN of an UPDATE-only
-- trigger); "alter table ... alter constraint ... not deferrable" for each foreign key this made
-- deferrable: every deferrable foreign key between brand tables that includes owner_id, except
-- the four loop-closing ones of 20261111130000 and the seven created deferrable in the baseline.

begin;

-- 1. The brand's tables ---------------------------------------------------------------------

-- Every table whose rows belong to one brand: a uuid owner_id (the workspace) and a uuid
-- project_id. public.projects itself and public.generation_outputs (tied to a brand through
-- its run) are handled by name.
create function fluid_private.brand_move_tables() returns setof regclass
language sql stable security definer set search_path = '' as $$
  select c.oid::regclass
    from pg_catalog.pg_class c
   where c.relnamespace in ('public'::regnamespace, 'fluid_private'::regnamespace)
     and c.relkind in ('r', 'p') and not c.relispartition
     and exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attname = 'owner_id'
                    and a.atttypid = 'uuid'::regtype and not a.attisdropped)
     and exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attname = 'project_id'
                    and a.atttypid = 'uuid'::regtype and not a.attisdropped)
   order by c.oid::regclass::text;
$$;
revoke all on function fluid_private.brand_move_tables() from public, anon, authenticated, service_role;

-- Foreign keys between brand tables that include owner_id become deferrable. A foreign key
-- that includes owner_id and leads from a brand table to anything but a brand table, the
-- workspace or the old usage account, or into a brand table from elsewhere, would make a
-- brand unmovable: the migration fails instead.
do $$
declare fk record; brand regclass[]; bad text;
begin
  select pg_catalog.array_agg(t) || 'public.projects'::regclass into brand from fluid_private.brand_move_tables() t;
  select pg_catalog.string_agg(con.conname, ', ') into bad
    from pg_catalog.pg_constraint con
   where con.contype = 'f'
     and (con.conrelid::regclass = any (brand) or con.confrelid::regclass = any (brand))
     and not (con.conrelid::regclass = any (brand) and con.confrelid::regclass = any (brand))
     and exists (select 1 from pg_catalog.pg_attribute a
                  where a.attrelid = con.conrelid and a.attname = 'owner_id' and a.attnum = any (con.conkey))
     and con.confrelid not in ('public.workspaces'::regclass, 'public.usage_accounts'::regclass);
  if bad is not null then raise exception 'brand move: foreign keys leave the brand: %', bad; end if;

  for fk in
    select con.conrelid::regclass as rel, con.conname
      from pg_catalog.pg_constraint con
     where con.contype = 'f' and not con.condeferrable
       and con.conrelid::regclass = any (brand) and con.confrelid::regclass = any (brand)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = con.conrelid and a.attname = 'owner_id' and a.attnum = any (con.conkey))
     order by 1, 2
  loop
    execute pg_catalog.format('alter table %s alter constraint %I deferrable initially immediate', fk.rel, fk.conname);
  end loop;
end $$;

-- 2. Moves -------------------------------------------------------------------------------

-- One row per move. state: copying (files being copied; the brand is still in its source
-- workspace) -> moved (re-keyed; old files being deleted) -> completed; or copying ->
-- cancelling (copies being deleted) -> cancelled. A deleted brand or workspace takes its moves
-- with it; requested_by forgets a deleted account.
create table fluid_private.brand_moves (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  source_workspace_id uuid not null references public.workspaces (id) on delete cascade,
  target_workspace_id uuid not null references public.workspaces (id) on delete cascade,
  requested_by uuid references auth.users (id) on delete set null,
  state text not null default 'copying'
    constraint brand_moves_state_check check (state in ('copying', 'moved', 'completed', 'cancelling', 'cancelled')),
  reason text constraint brand_moves_reason_check check (reason is null or reason ~ '^[a-z_]{1,64}$'),
  attempts integer not null default 1 constraint brand_moves_attempts_check check (attempts > 0),
  files_copied bigint not null default 0 constraint brand_moves_files_copied_check check (files_copied >= 0),
  files_removed bigint not null default 0 constraint brand_moves_files_removed_check check (files_removed >= 0),
  moved_rows bigint not null default 0 constraint brand_moves_moved_rows_check check (moved_rows >= 0),
  requested_at timestamptz not null default clock_timestamp(),
  moved_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  constraint brand_moves_workspaces_check check (source_workspace_id <> target_workspace_id),
  constraint brand_moves_moved_check check ((state in ('moved', 'completed')) = (moved_at is not null)),
  constraint brand_moves_finished_check check ((state in ('completed', 'cancelled')) = (finished_at is not null))
);
create unique index brand_moves_one_open on fluid_private.brand_moves (project_id)
  where state in ('copying', 'moved', 'cancelling');
create index brand_moves_project on fluid_private.brand_moves (project_id, requested_at desc);
create index brand_moves_open on fluid_private.brand_moves (updated_at) where state in ('copying', 'moved', 'cancelling');
alter table fluid_private.brand_moves enable row level security;
revoke all on table fluid_private.brand_moves from public, anon, authenticated, service_role;

-- The re-key's own transaction, while it runs. Only public.brand_move_rekey writes it and the
-- row is removed before that transaction commits.
create table fluid_private.brand_move_transactions (
  xact xid8 primary key,
  move_id uuid not null,
  project_id uuid not null,
  source_workspace_id uuid not null,
  target_workspace_id uuid not null,
  started_at timestamptz not null default clock_timestamp()
);
alter table fluid_private.brand_move_transactions enable row level security;
revoke all on table fluid_private.brand_move_transactions from public, anon, authenticated, service_role;

-- True only inside the re-key's own transaction, for a row of the brand it moves whose owner
-- changes from the move's source to its target. Postgres checks EXECUTE on a function in a
-- trigger's WHEN condition when it prepares the condition, even where the setting is empty and
-- the call is skipped: so every role that updates brand rows itself needs it. Today that is the
-- table owner (the SECURITY DEFINER functions) and the shared Identity writer helper
-- (fluid_identity_writer_definer_v1, which updates assets, identity_sessions, ...); a role given
-- UPDATE on a brand table later must be granted this too, or its updates fail loudly. It reveals
-- only whether the caller's own transaction is a registered re-key, which only
-- public.brand_move_rekey can make true: setting embel.brand_move by hand changes nothing.
create function fluid_private.brand_move_rekeying(p_project uuid, p_old_owner uuid, p_new_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from fluid_private.brand_move_transactions t
                  where t.xact = pg_catalog.pg_current_xact_id_if_assigned()
                    and t.project_id = p_project
                    and t.source_workspace_id = p_old_owner
                    and t.target_workspace_id = p_new_owner);
$$;
revoke all on function fluid_private.brand_move_rekeying(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function fluid_private.brand_move_rekeying(uuid, uuid, uuid) to fluid_identity_writer_definer_v1;

-- 3. The trigger exception for the re-key ----------------------------------------------------

do $$
declare
  guard constant text := '(CASE WHEN COALESCE(pg_catalog.current_setting(''embel.brand_move'', true), '''') = '''' THEN true '
    || 'ELSE NOT (new.project_id IS NOT DISTINCT FROM old.project_id '
    || 'AND fluid_private.brand_move_rekeying(old.project_id, old.owner_id, new.owner_id)) END)';
  -- Reviewed: these refuse or check an UPDATE of a brand row and would refuse the re-key.
  exempt constant text[] := array[
    'fluid_private.guard_project_content_lifecycle()',
    'fluid_private.prevent_history_change()',
    'fluid_private.home_attachment_immutable()',
    'fluid_private.logo_direction_publication_immutable()',
    'fluid_private.logo_export_publication_immutable()',
    'fluid_private.shared_job_admission_immutable()',
    'fluid_private.api_text_admission_immutable()',
    'fluid_private.protect_api_text_dispatch()',
    'fluid_private.guard_hidden_inspiration_choice()'];
  -- Reviewed: these accept the re-key's change as it is (owner_id and paths only) and keep firing.
  safe constant text[] := array[
    'fluid_private.guard_project_job_admission()',
    'fluid_private.protect_job_plan()',
    'fluid_private.asset_library_protect_purpose()',
    'fluid_private.validate_identity_reference_reaction()'];
  brand regclass[]; t record; timing text; events text[]; unreviewed text;
begin
  select pg_catalog.array_agg(x) into brand from fluid_private.brand_move_tables() x;
  for t in
    select tg.tgrelid::regclass as rel, tg.tgname, tg.tgtype, tg.tgfoid::regprocedure as fn, tg.tgqual, tg.tgnargs,
           tg.tgconstraint, tg.tgenabled, tg.tgoldtable, tg.tgnewtable,
           (select pg_catalog.string_agg(pg_catalog.quote_ident(a.attname), ', ' order by k.ord)
              from unnest(tg.tgattr::int2[]) with ordinality k(attnum, ord)
              join pg_catalog.pg_attribute a on a.attrelid = tg.tgrelid and a.attnum = k.attnum) as update_columns
      from pg_catalog.pg_trigger tg
     where not tg.tgisinternal
       and tg.tgrelid::regclass = any (brand)
       and (tg.tgtype & 1) = 1 and (tg.tgtype & 16) = 16
       and tg.tgfoid::regprocedure::text = any (exempt)
     order by tg.tgrelid::regclass::text, tg.tgname
  loop
    if t.tgqual is not null or t.tgnargs <> 0 or t.tgconstraint <> 0 or t.tgenabled <> 'O'
       or t.tgoldtable is not null or t.tgnewtable is not null or (t.tgtype & 64) = 64 then
      raise exception 'brand move guard: unexpected trigger shape %.%', t.rel, t.tgname;
    end if;
    timing := case when (t.tgtype & 2) = 2 then 'BEFORE' else 'AFTER' end;
    events := array[]::text[];
    if (t.tgtype & 4) = 4 then events := events || 'INSERT'::text; end if;
    if (t.tgtype & 8) = 8 then events := events || 'DELETE'::text; end if;
    execute pg_catalog.format('drop trigger %I on %s', t.tgname, t.rel);
    if pg_catalog.cardinality(events) > 0 then
      execute pg_catalog.format('create trigger %I %s %s on %s for each row execute function %s',
        t.tgname, timing, pg_catalog.array_to_string(events, ' OR '), t.rel, t.fn);
      execute pg_catalog.format('create trigger %I %s %s on %s for each row when %s execute function %s',
        t.tgname || '_on_update', timing,
        case when t.update_columns is null then 'UPDATE' else 'UPDATE OF ' || t.update_columns end,
        t.rel, guard, t.fn);
    else
      execute pg_catalog.format('create trigger %I %s %s on %s for each row when %s execute function %s',
        t.tgname, timing,
        case when t.update_columns is null then 'UPDATE' else 'UPDATE OF ' || t.update_columns end,
        t.rel, guard, t.fn);
    end if;
  end loop;

  select pg_catalog.string_agg(x.tgrelid::regclass::text || ' ' || x.tgname || ' ' || x.tgfoid::regprocedure::text, ', ')
    into unreviewed
    from pg_catalog.pg_trigger x
   where not x.tgisinternal
     and (x.tgrelid::regclass = any (brand) or x.tgrelid = 'public.generation_outputs'::regclass)
     and (x.tgtype & 1) = 1 and (x.tgtype & 16) = 16
     and not (x.tgfoid::regprocedure::text = any (safe)
              or (x.tgfoid::regprocedure::text = any (exempt)
                  and pg_catalog.pg_get_triggerdef(x.oid) like '%brand_move_rekeying(%'));
  if unreviewed is not null then
    raise exception 'brand move guard: unreviewed UPDATE triggers: %', unreviewed;
  end if;
end $$;

-- 4. While a brand's files are being copied, no new step can start on it -----------------------
-- Its outputs would be written under the old workspace after the copy listed them.

create function fluid_private.brand_move_blocks_new_runs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from fluid_private.brand_moves m where m.project_id = new.project_id and m.state = 'copying') then
    raise exception 'brand_moving' using errcode = '55000';
  end if;
  return new;
end $$;
revoke all on function fluid_private.brand_move_blocks_new_runs() from public, anon, authenticated, service_role;
create trigger brand_move_blocks_new_runs before insert on public.generation_runs
  for each row execute function fluid_private.brand_move_blocks_new_runs();

-- 5. Helpers -----------------------------------------------------------------------------------

create function fluid_private.brand_move_json(m fluid_private.brand_moves) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id, 'projectId', m.project_id,
    'sourceWorkspaceId', m.source_workspace_id, 'targetWorkspaceId', m.target_workspace_id,
    'sourceWorkspaceName', (select w.name from public.workspaces w where w.id = m.source_workspace_id),
    'targetWorkspaceName', (select w.name from public.workspaces w where w.id = m.target_workspace_id),
    'state', m.state, 'reason', m.reason, 'filesCopied', m.files_copied, 'filesRemoved', m.files_removed,
    'requestedAt', m.requested_at, 'movedAt', m.moved_at, 'finishedAt', m.finished_at);
$$;
revoke all on function fluid_private.brand_move_json(fluid_private.brand_moves) from public, anon, authenticated, service_role;

-- Why the brand cannot be moved right now, or null: in the trash, a step running (engine runs,
-- or old-system jobs and reservations still open), or names copied to or from another brand
-- (their origin is checked against the other brand, which must stay in the same workspace).
create function fluid_private.brand_move_obstacle(p public.projects) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p.deleted_at is not null or p.deletion_requested_at is not null then 'brand_deleted'
    when exists (select 1 from public.generation_runs g where g.project_id = p.id and g.status in ('queued', 'running'))
      or exists (select 1 from public.jobs j where j.project_id = p.id and j.owner_id = p.owner_id
                   and j.state in ('queued', 'running', 'partial', 'cancel_requested', 'needs_reconciliation'))
      or exists (select 1 from public.usage_reservations u where u.project_id = p.id and u.owner_id = p.owner_id and u.state = 'active')
      then 'brand_busy'
    when exists (select 1 from public.name_candidates c
                  where (c.project_id = p.id and c.source_project_id is not null and c.source_project_id <> p.id)
                     or (c.source_project_id = p.id and c.project_id <> p.id))
      then 'brand_linked_names'
  end;
$$;
revoke all on function fluid_private.brand_move_obstacle(public.projects) from public, anon, authenticated, service_role;

-- The brand's Storage objects under one workspace: <workspace>/<brand>/... and the brand's
-- attached Home files <workspace>/home/<file>/...
create function fluid_private.brand_move_objects(p_project uuid, p_workspace uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select o.name from storage.objects o
   where o.bucket_id = 'fluid-assets'
     and (pg_catalog.starts_with(o.name, p_workspace::text || '/' || p_project::text || '/')
          or (pg_catalog.starts_with(o.name, p_workspace::text || '/home/')
              and pg_catalog.split_part(o.name, '/', 3) in
                    (select h.id::text from public.home_attachments h where h.project_id = p_project)))
   order by o.name;
$$;
revoke all on function fluid_private.brand_move_objects(uuid, uuid) from public, anon, authenticated, service_role;

-- The same path under another workspace (a workspace id is 36 characters).
create function fluid_private.brand_move_path(p_name text, p_workspace uuid) returns text
language sql immutable set search_path = '' as $$
  select p_workspace::text || pg_catalog.substr(p_name, 37);
$$;
revoke all on function fluid_private.brand_move_path(text, uuid) from public, anon, authenticated, service_role;

-- 6. Requesting and reading a move (the signed-in person) ----------------------------------------

-- Opens a move of a brand to another workspace, or returns the unfinished move to the same
-- workspace so it can be resumed. Only the owner of the brand's workspace may move it, and
-- only to a workspace they belong to; anyone else is told the brand is not found.
create function public.request_brand_move(p_project_id uuid, p_target_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); p public.projects; m fluid_private.brand_moves; obstacle text;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_project_id is null or p_target_workspace_id is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into p from public.projects where id = p_project_id;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;

  -- An unfinished move of this brand to the same workspace, asked again by the owner of the
  -- workspace it leaves: resumed (once re-keyed, the brand is already in the target).
  select * into m from fluid_private.brand_moves
   where project_id = p_project_id and state in ('copying', 'moved', 'cancelling') for update;
  if found then
    if exists (select 1 from public.workspace_members x
                where x.workspace_id = m.source_workspace_id and x.user_id = me and x.role = 'owner') then
      if m.target_workspace_id = p_target_workspace_id and m.state in ('copying', 'moved') then
        update fluid_private.brand_moves set attempts = attempts + 1, requested_by = me, updated_at = clock_timestamp()
         where id = m.id returning * into m;
        return fluid_private.brand_move_json(m);
      end if;
      raise exception 'brand_move_active' using errcode = 'PT409';
    end if;
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.workspace_members x
                  where x.workspace_id = p.owner_id and x.user_id = me and x.role = 'owner') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  -- The lock start_generation takes for this workspace: no step is admitted while this checks.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p.owner_id::text, 0));
  select * into p from public.projects where id = p_project_id for update;
  if not found or not exists (select 1 from public.workspace_members x
                               where x.workspace_id = p.owner_id and x.user_id = me and x.role = 'owner') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Neither workspace may be on its way out (part 3 hides a workspace being deleted at once).
  if exists (select 1 from public.workspaces w where w.id = p.owner_id and w.deletion_requested_at is not null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_target_workspace_id = p.owner_id
     or not exists (select 1 from public.workspace_members x join public.workspaces w on w.id = x.workspace_id
                     where x.workspace_id = p_target_workspace_id and x.user_id = me and w.deletion_requested_at is null) then
    raise exception 'move_target_unavailable' using errcode = '22023';
  end if;
  obstacle := fluid_private.brand_move_obstacle(p);
  if obstacle = 'brand_deleted' then raise exception 'project_deleted' using errcode = 'PT409'; end if;
  if obstacle is not null then raise exception '%', obstacle using errcode = 'PT409'; end if;

  insert into fluid_private.brand_moves (project_id, source_workspace_id, target_workspace_id, requested_by)
    values (p.id, p.owner_id, p_target_workspace_id, me)
    returning * into m;
  return fluid_private.brand_move_json(m);
end $$;
revoke all on function public.request_brand_move(uuid, uuid) from public, anon, service_role;
grant execute on function public.request_brand_move(uuid, uuid) to authenticated;

-- The latest move of a brand, for a member of its source or target workspace; null when none.
create function public.get_brand_move(p_project_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); m fluid_private.brand_moves;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into m from fluid_private.brand_moves x
   where x.project_id = p_project_id
     and exists (select 1 from public.workspace_members w
                  where w.user_id = me and w.workspace_id in (x.source_workspace_id, x.target_workspace_id))
   order by x.requested_at desc, x.id
   limit 1;
  if not found then return null; end if;
  return fluid_private.brand_move_json(m);
end $$;
revoke all on function public.get_brand_move(uuid) from public, anon, service_role;
grant execute on function public.get_brand_move(uuid) to authenticated;

-- 7. Server steps (service_role) -----------------------------------------------------------------

create function public.brand_move_status(p_move uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m fluid_private.brand_moves;
begin
  select * into m from fluid_private.brand_moves where id = p_move;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  return fluid_private.brand_move_json(m);
end $$;

-- Files still to copy to the target: every object of the brand under the source workspace
-- whose counterpart under the target is missing. Empty unless the move is copying or moved.
create function public.brand_move_pending_copies(p_move uuid, p_limit integer default 100)
returns table (source_path text, target_path text)
language plpgsql stable security definer set search_path = '' as $$
declare m fluid_private.brand_moves;
begin
  select * into m from fluid_private.brand_moves where id = p_move;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if m.state not in ('copying', 'moved') then return; end if;
  return query
    select o, fluid_private.brand_move_path(o, m.target_workspace_id)
      from fluid_private.brand_move_objects(m.project_id, m.source_workspace_id) o
     where not exists (select 1 from storage.objects x
                        where x.bucket_id = 'fluid-assets' and x.name = fluid_private.brand_move_path(o, m.target_workspace_id))
     order by o
     limit least(greatest(coalesce(p_limit, 100), 1), 1000);
end $$;

create function public.brand_move_record_copies(p_move uuid, p_count integer) returns void
language sql security definer set search_path = '' as $$
  update fluid_private.brand_moves
     set files_copied = files_copied + greatest(coalesce(p_count, 0), 0), updated_at = clock_timestamp()
   where id = p_move;
$$;

-- The re-key, in one transaction. Returns the move: "moved" once done; "copying" with
-- filesPending when a file of the brand has not been copied yet (copy, then call again);
-- "cancelling" with a reason when the brand can no longer be moved. A brand that changed
-- while this ran (a row written meanwhile, a lock not obtained within 10 seconds) raises
-- brand_changed (40001): nothing was changed, and calling again is safe.
create function public.brand_move_rekey(p_move uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m fluid_private.brand_moves; p public.projects; s uuid; t uuid; v_reason text;
  tbl regclass; cols text; sql text; n bigint; moved bigint := 0; pass_moved bigint; pass integer := 0;
  leftover text; tables jsonb := '{}'::jsonb;
begin
  select * into m from fluid_private.brand_moves where id = p_move for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if m.state <> 'copying' then return fluid_private.brand_move_json(m); end if;
  s := m.source_workspace_id; t := m.target_workspace_id;
  perform pg_catalog.set_config('lock_timeout', '10s', true);
  -- The order start_generation uses (the workspace's lock, then rows): no step is admitted mid-move.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || s::text, 0));
  select * into p from public.projects where id = m.project_id for update;

  v_reason := case
    when not found or p.owner_id <> s then 'brand_changed'
    when m.requested_by is null
      or not exists (select 1 from public.workspace_members x
                      where x.workspace_id = s and x.user_id = m.requested_by and x.role = 'owner') then 'not_owner'
    when not exists (select 1 from public.workspace_members x join public.workspaces w on w.id = x.workspace_id
                      where x.workspace_id = t and x.user_id = m.requested_by and w.deletion_requested_at is null)
      or exists (select 1 from public.workspaces w where w.id = s and w.deletion_requested_at is not null)
      then 'target_unavailable'
    else fluid_private.brand_move_obstacle(p)
  end;
  if v_reason is not null then
    update fluid_private.brand_moves set state = 'cancelling', reason = v_reason, updated_at = clock_timestamp()
     where id = m.id returning * into m;
    return fluid_private.brand_move_json(m);
  end if;

  if exists (select 1 from fluid_private.brand_move_objects(m.project_id, s) o
              where not exists (select 1 from storage.objects x
                                 where x.bucket_id = 'fluid-assets' and x.name = fluid_private.brand_move_path(o, t))) then
    return fluid_private.brand_move_json(m) || jsonb_build_object('filesPending', true);
  end if;

  begin
    insert into fluid_private.brand_move_transactions (xact, move_id, project_id, source_workspace_id, target_workspace_id)
      values (pg_catalog.pg_current_xact_id(), m.id, m.project_id, s, t);
    perform pg_catalog.set_config('embel.brand_move', m.project_id::text, true);
    -- Every foreign key between the brand's tables is checked once, by SET CONSTRAINTS ALL
    -- IMMEDIATE below, after every table has its new owner.
    set constraints all deferred;

    -- Old-system reservations point at a usage account of their owner.
    if exists (select 1 from public.usage_reservations u where u.project_id = m.project_id and u.owner_id = s) then
      insert into public.usage_accounts (owner_id) values (t) on conflict (owner_id) do nothing;
    end if;
    update public.projects set owner_id = t where id = m.project_id and owner_id = s;
    get diagnostics n = row_count;
    moved := moved + n;
    tables := jsonb_build_object('public.projects', n);

    -- Passes until nothing is left: a row committed while a pass ran is caught by the next.
    loop
      pass := pass + 1; pass_moved := 0;
      for tbl in select x from fluid_private.brand_move_tables() x loop
        select pg_catalog.string_agg(
                 case when a.atttypid in ('jsonb'::regtype, 'json'::regtype) then
                        pg_catalog.format('%1$I = case when pg_catalog.strpos(%1$I::text, $4) > 0 then pg_catalog.replace(%1$I::text, $4, $5)::%2$s else %1$I end',
                                          a.attname, pg_catalog.format_type(a.atttypid, null))
                      else
                        pg_catalog.format('%1$I = case when pg_catalog.starts_with(%1$I, $4 || ''/'') then $5 || pg_catalog.substr(%1$I, 37) else %1$I end',
                                          a.attname)
                 end, ', ' order by a.attnum)
          into cols
          from pg_catalog.pg_attribute a
         where a.attrelid = tbl and a.attnum > 0 and not a.attisdropped
           and (a.atttypid in ('jsonb'::regtype, 'json'::regtype)
                or (a.attname = 'storage_path' and a.atttypid = 'text'::regtype));
        sql := pg_catalog.format('update %s set owner_id = $3%s where project_id = $1 and owner_id = $2',
                                 tbl, case when cols is null then '' else ', ' || cols end);
        execute sql using m.project_id, s, t, s::text, t::text;
        get diagnostics n = row_count;
        if n > 0 then
          pass_moved := pass_moved + n;
          tables := tables || jsonb_build_object(tbl::text, coalesce((tables ->> tbl::text)::bigint, 0) + n);
        end if;
      end loop;
      -- The outputs of the brand's runs (their runs moved above).
      update public.generation_outputs o
         set owner_id = t,
             output = case when pg_catalog.strpos(o.output::text, s::text) > 0
                           then pg_catalog.replace(o.output::text, s::text, t::text)::jsonb else o.output end
       where o.owner_id = s and o.run_id in (select g.id from public.generation_runs g where g.project_id = m.project_id);
      get diagnostics n = row_count;
      if n > 0 then
        pass_moved := pass_moved + n;
        tables := tables || jsonb_build_object('public.generation_outputs',
                                               coalesce((tables ->> 'public.generation_outputs')::bigint, 0) + n);
      end if;
      moved := moved + pass_moved;
      exit when pass_moved = 0 or pass >= 3;
    end loop;

    -- Nothing of the brand may stay behind.
    for tbl in select x from fluid_private.brand_move_tables() x loop
      execute pg_catalog.format('select exists (select 1 from %s where project_id = $1 and owner_id = $2)', tbl)
        into strict leftover using m.project_id, s;
      if leftover::boolean then raise exception 'brand_changed' using errcode = '40001', detail = tbl::text; end if;
    end loop;

    set constraints all immediate;
    delete from fluid_private.brand_move_transactions where xact = pg_catalog.pg_current_xact_id();
    perform pg_catalog.set_config('embel.brand_move', '', true);
  exception
    -- A key the target workspace already uses (an idempotency or request key): the brand cannot
    -- join it. Everything above was undone.
    when unique_violation then
      update fluid_private.brand_moves set state = 'cancelling', reason = 'move_conflict', updated_at = clock_timestamp()
       where id = m.id returning * into m;
      return fluid_private.brand_move_json(m);
    when foreign_key_violation then
      raise exception 'brand_changed' using errcode = '40001';
  end;

  update fluid_private.brand_moves
     set state = 'moved', moved_at = clock_timestamp(), moved_rows = moved, updated_at = clock_timestamp()
   where id = m.id returning * into m;
  return fluid_private.brand_move_json(m) || jsonb_build_object('tables', tables);
end $$;

-- Files to delete: once moved, the brand's old files under the source workspace whose copy
-- exists (a file without one is listed by brand_move_pending_copies and copied first); once
-- cancelling, the copies under the target. Refuses to list a workspace's files the brand
-- still uses.
create function public.brand_move_pending_removals(p_move uuid, p_limit integer default 100)
returns setof text
language plpgsql stable security definer set search_path = '' as $$
declare m fluid_private.brand_moves; owner uuid;
begin
  select * into m from fluid_private.brand_moves where id = p_move;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select p.owner_id into owner from public.projects p where p.id = m.project_id;
  if m.state = 'moved' then
    if owner is distinct from m.target_workspace_id then raise exception 'brand_move_state' using errcode = '55000'; end if;
    return query
      select o from fluid_private.brand_move_objects(m.project_id, m.source_workspace_id) o
       where exists (select 1 from storage.objects x
                      where x.bucket_id = 'fluid-assets' and x.name = fluid_private.brand_move_path(o, m.target_workspace_id))
       order by o
       limit least(greatest(coalesce(p_limit, 100), 1), 1000);
  elsif m.state = 'cancelling' then
    if owner is not null and owner <> m.source_workspace_id then raise exception 'brand_move_state' using errcode = '55000'; end if;
    return query
      select o from fluid_private.brand_move_objects(m.project_id, m.target_workspace_id) o
       order by o
       limit least(greatest(coalesce(p_limit, 100), 1), 1000);
  end if;
end $$;

create function public.brand_move_record_removals(p_move uuid, p_count integer) returns void
language sql security definer set search_path = '' as $$
  update fluid_private.brand_moves
     set files_removed = files_removed + greatest(coalesce(p_count, 0), 0), updated_at = clock_timestamp()
   where id = p_move;
$$;

-- Closes a move whose files are all in place: moved -> completed, cancelling -> cancelled.
-- Otherwise returns it unchanged with filesPending.
create function public.brand_move_finish(p_move uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m fluid_private.brand_moves; pending boolean;
begin
  select * into m from fluid_private.brand_moves where id = p_move for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if m.state = 'moved' then
    pending := exists (select 1 from fluid_private.brand_move_objects(m.project_id, m.source_workspace_id));
    if not pending then
      update fluid_private.brand_moves set state = 'completed', finished_at = clock_timestamp(), updated_at = clock_timestamp()
       where id = m.id returning * into m;
    end if;
  elsif m.state = 'cancelling' then
    pending := exists (select 1 from fluid_private.brand_move_objects(m.project_id, m.target_workspace_id));
    if not pending then
      update fluid_private.brand_moves set state = 'cancelled', finished_at = clock_timestamp(), updated_at = clock_timestamp()
       where id = m.id returning * into m;
    end if;
  else
    pending := m.state = 'copying';
  end if;
  return fluid_private.brand_move_json(m) || jsonb_build_object('filesPending', coalesce(pending, false));
end $$;

-- Unfinished moves not touched for p_min_age, for the clean-up job to finish.
create function public.brand_moves_pending(p_min_age interval default interval '15 minutes', p_limit integer default 20)
returns table (move_id uuid, state text)
language sql stable security definer set search_path = '' as $$
  select m.id, m.state from fluid_private.brand_moves m
   where m.state in ('copying', 'moved', 'cancelling') and m.updated_at < clock_timestamp() - p_min_age
   order by m.updated_at
   limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

revoke all on function public.brand_move_status(uuid), public.brand_move_pending_copies(uuid, integer),
  public.brand_move_record_copies(uuid, integer), public.brand_move_rekey(uuid),
  public.brand_move_pending_removals(uuid, integer), public.brand_move_record_removals(uuid, integer),
  public.brand_move_finish(uuid), public.brand_moves_pending(interval, integer)
  from public, anon, authenticated;
grant execute on function public.brand_move_status(uuid), public.brand_move_pending_copies(uuid, integer),
  public.brand_move_record_copies(uuid, integer), public.brand_move_rekey(uuid),
  public.brand_move_pending_removals(uuid, integer), public.brand_move_record_removals(uuid, integer),
  public.brand_move_finish(uuid), public.brand_moves_pending(interval, integer)
  to service_role;

commit;
