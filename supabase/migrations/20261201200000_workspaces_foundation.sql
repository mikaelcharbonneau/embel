-- Workspaces, part 1: the foundation (docs/workspaces.md). Nothing changes for anyone yet.
--
-- The owner decided on December 1, 2026 that brands, files, credits and plans will belong to
-- a workspace that several people can share. Until now they belong to one account: every
-- owned row carries owner_id = the account's id. This migration lays the foundation without
-- changing what anyone sees or can do:
--
--   1. public.workspaces and public.workspace_members (owner or member), the permanent record
--      of who has received the free monthly credits (fluid_private.free_allowance_claims), and
--      the member limit of each plan (fluid_private.plans.max_members: Free 1, Pro 3,
--      Studio 10, counting the owner).
--   2. Every account gets a first workspace WHOSE ID IS THE ACCOUNT'S ID, so every existing
--      owner_id, storage path (<owner>/<project>/...), credit account and billing row already
--      names the right workspace: no data is rewritten. A trigger does the same for accounts
--      created from now on. (A later part gives new workspaces random ids.)
--   3. The foreign keys of the data that will belong to a workspace (brands, Home files, runs,
--      credits, billing) point at public.workspaces instead of auth.users. Tables about a
--      person (profile, admin list, sign-in and worker principals) keep pointing at auth.users.
--   4. The daily clean-up of orphaned files (public.orphaned_storage_objects) treats a path as
--      owned when its first segment is a workspace, not only an account; otherwise it would
--      delete a shared workspace's files a day after they were written.
--   5. Account deletion (public.account_deletion_purge) also removes the person's memberships
--      and their first workspace, once the workspace's data is gone. Memberships and the
--      workspace's creator refer to auth.users without cascade, so, as before, an account
--      disappears only through the purge.
--
-- Access rules and functions still compare owner_id with auth.uid(); that stays correct
-- because each workspace's id equals its only member's id. No grant is given on the new
-- tables: nobody can read or write them except through functions added in later parts.
--
-- Rollback (only before any workspace with another id or member exists): restore the two
-- functions from 20261110200000_account_deletion_and_export.sql (orphaned_storage_objects)
-- and 20261111130000_account_purge_foreign_key_cycles.sql (account_deletion_purge), point
-- each foreign key in step 3 back at auth.users(id) with its old ON DELETE action, drop the
-- trigger embel_first_workspace, the two functions, the column plans.max_members and the
-- three new tables.

begin;

-- 1. Tables -------------------------------------------------------------------

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null
    constraint workspaces_name_check
    check (char_length(name) between 1 and 80 and name = pg_catalog.btrim(name) and name !~ '[[:cntrl:]]'),
  -- Who created it; cleared by the account purge. No cascade: see step 5.
  created_by uuid references auth.users (id),
  -- This workspace receives the Free plan's monthly credits (one workspace per person, ever).
  free_allowance boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.workspaces enable row level security;
alter table public.workspaces force row level security;
revoke all on table public.workspaces from public, anon, authenticated;

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- No cascade: an account is deleted only through the purge, which removes its memberships.
  user_id uuid not null references auth.users (id),
  role text not null constraint workspace_members_role_check check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create unique index workspace_members_one_owner on public.workspace_members (workspace_id) where role = 'owner';
create index workspace_members_user_id on public.workspace_members (user_id);
alter table public.workspace_members enable row level security;
alter table public.workspace_members force row level security;
revoke all on table public.workspace_members from public, anon, authenticated;

-- Kept when the workspace or the account is deleted, so the free credits are granted once.
create table fluid_private.free_allowance_claims (
  user_id uuid primary key,
  workspace_id uuid not null,
  claimed_at timestamptz not null default now()
);
revoke all on table fluid_private.free_allowance_claims from public, anon, authenticated;

alter table fluid_private.plans
  add column max_members integer not null default 1
  constraint plans_max_members_check check (max_members between 1 and 1000);
update fluid_private.plans set max_members = case id when 'pro' then 3 when 'studio' then 10 else 1 end;

-- 2. A first workspace for every account -----------------------------------------

create function fluid_private.create_first_workspace(p_user uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspaces (id, name, created_by, free_allowance)
    values (p_user, p_name, p_user, true)
    on conflict (id) do nothing;
  insert into public.workspace_members (workspace_id, user_id, role)
    values (p_user, p_user, 'owner')
    on conflict (workspace_id, user_id) do nothing;
  insert into fluid_private.free_allowance_claims (user_id, workspace_id)
    values (p_user, p_user)
    on conflict (user_id) do nothing;
  return p_user;
end $$;
revoke all on function fluid_private.create_first_workspace(uuid, text) from public, anon, authenticated, service_role;

create function fluid_private.first_workspace_for_new_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform fluid_private.create_first_workspace(new.id, 'My workspace');
  return null;
end $$;
revoke all on function fluid_private.first_workspace_for_new_account() from public, anon, authenticated, service_role;

create trigger embel_first_workspace after insert on auth.users
  for each row execute function fluid_private.first_workspace_for_new_account();

-- Existing accounts: named after the profile's first name when there is one.
select fluid_private.create_first_workspace(
         u.id,
         coalesce(
           pg_catalog.left(nullif(pg_catalog.split_part(pg_catalog.btrim(p.full_name), ' ', 1), ''), 60) || '’s workspace',
           'My workspace'))
  from auth.users u
  left join public.account_profiles p on p.owner_id = u.id;

-- 3. Workspace data points at its workspace ------------------------------------------

do $$
declare
  t record; missing bigint;
begin
  for t in
    select * from (values
      ('public.projects',                         'projects_owner_id_fkey',                          'no action'),
      ('public.ideas',                            'ideas_owner_id_fkey',                             'no action'),
      ('public.usage_accounts',                   'usage_accounts_owner_id_fkey',                    'no action'),
      ('public.home_attachments',                 'home_attachments_owner_id_fkey',                  'no action'),
      ('public.home_attachment_project_requests', 'home_attachment_project_requests_owner_id_fkey',  'no action'),
      ('fluid_private.project_create_requests',   'project_create_requests_owner_id_fkey',           'no action'),
      ('public.generation_runs',                  'generation_runs_owner_id_fkey',                   'cascade'),
      ('public.generation_outputs',               'generation_outputs_owner_id_fkey',                'cascade'),
      ('public.credit_accounts',                  'credit_accounts_owner_id_fkey',                   'cascade'),
      ('public.credit_entries',                   'credit_entries_owner_id_fkey',                    'cascade'),
      ('public.standalone_name_jobs',             'standalone_name_jobs_owner_id_fkey',              'cascade'),
      ('fluid_private.billing_customers',         'billing_customers_owner_id_fkey',                 'cascade'),
      ('fluid_private.billing_subscriptions',     'billing_subscriptions_owner_id_fkey',             'cascade'),
      ('fluid_private.billing_invoice_grants',    'billing_invoice_grants_owner_id_fkey',            'cascade')
    ) as v(rel, conname, on_delete)
  loop
    execute pg_catalog.format(
      'select count(*) from %s x where not exists (select 1 from public.workspaces w where w.id = x.owner_id)', t.rel)
      into missing;
    if missing > 0 then
      raise exception 'workspaces foundation: % has % rows whose owner has no workspace', t.rel, missing;
    end if;
    execute pg_catalog.format('alter table %s drop constraint %I', t.rel, t.conname);
    execute pg_catalog.format(
      'alter table %s add constraint %I foreign key (owner_id) references public.workspaces (id) on delete %s',
      t.rel, t.conname, t.on_delete);
  end loop;
end $$;

-- 4. Orphaned files: a path is owned when its first segment is a workspace --------------

create or replace function public.orphaned_storage_objects(p_after text default null, p_limit integer default 500)
returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  return query select o.name from storage.objects o
   where o.bucket_id = 'fluid-assets'
     and (p_after is null or o.name > p_after)
     and o.created_at < clock_timestamp() - interval '1 day'
     and (
       pg_catalog.split_part(o.name, '/', 1) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not exists (select 1 from public.workspaces w where w.id::text = pg_catalog.split_part(o.name, '/', 1))
       or (pg_catalog.split_part(o.name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           and not exists (select 1 from public.projects p where p.id::text = pg_catalog.split_part(o.name, '/', 2)))
     )
   order by o.name
   limit least(greatest(coalesce(p_limit, 500), 1), 1000);
end $$;
revoke all on function public.orphaned_storage_objects(text, integer) from public, anon, authenticated;
grant execute on function public.orphaned_storage_objects(text, integer) to service_role;

-- 5. Account deletion removes the person's memberships and first workspace -----------
-- The body of 20261111130000_account_purge_foreign_key_cycles.sql with one addition, marked
-- below: after every owned row is gone, the person's memberships, then their first workspace.

create or replace function public.account_deletion_purge(p_owner uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r fluid_private.account_deletion_receipts; t record; n bigint; m bigint; total bigint := 0;
  pass integer := 0; blocked text; progressed boolean; rows_sql text; tables jsonb := '{}'::jsonb;
begin
  if p_owner is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into r from fluid_private.account_deletion_receipts where pending_owner_id = p_owner for update;
  if not found then raise exception 'deletion_not_started' using errcode = 'P0002'; end if;
  -- The same lock start_generation takes: no run can be admitted mid-purge.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_owner::text, 0));

  insert into fluid_private.deleted_account_usage (receipt_id, source, kind, status, credits, cost_microusd, occurred_at)
    select r.id, 'credit_entry', e.kind, null, e.delta, 0, e.created_at from public.credit_entries e where e.owner_id = p_owner;
  insert into fluid_private.deleted_account_usage (receipt_id, source, kind, status, credits, cost_microusd, occurred_at, finished_at)
    select r.id, 'generation_run', g.kind, g.status, g.credits,
           coalesce((select sum(o.cost_microusd) from public.generation_outputs o where o.run_id = g.id), 0), g.created_at, g.finished_at
      from public.generation_runs g where g.owner_id = p_owner;
  insert into fluid_private.deleted_account_usage (receipt_id, source, kind, status, credits, cost_microusd, occurred_at, finished_at)
    select r.id, 'legacy_job', pg_catalog.left(j.operation, 100), j.state, null, j.actual_cost_microusd, j.created_at, j.finished_at
      from public.jobs j where j.owner_id = p_owner and j.actual_cost_microusd > 0;

  perform pg_catalog.set_config('embel.account_purge', p_owner::text, true);
  insert into fluid_private.account_purge_transactions (xact, subject_id) values (pg_catalog.pg_current_xact_id(), p_owner);
  -- Tables that refer to each other in a loop can only be emptied with the
  -- loop's deferrable foreign key checked at the end; SET CONSTRAINTS ALL
  -- IMMEDIATE below runs those checks before the purge returns.
  set constraints all deferred;

  -- Every table in the app's schemas with an owner column, in passes: a delete
  -- refused by a foreign key waits for the next pass, after its children are gone.
  loop
    pass := pass + 1; blocked := null; progressed := false;
    for t in
      select c.oid::regclass as rel,
             pg_catalog.string_agg(pg_catalog.format('%I = $1', a.attname), ' or ' order by a.attname) as owner_filter
        from pg_catalog.pg_class c
        join pg_catalog.pg_attribute a on a.attrelid = c.oid
       where c.relnamespace in ('public'::regnamespace, 'fluid_private'::regnamespace)
         and c.relkind in ('r', 'p') and not c.relispartition
         and a.attname in ('owner_id', 'auth_user_id') and a.atttypid = 'uuid'::regtype and not a.attisdropped
       group by c.oid
       order by c.oid::regclass::text
    loop
      rows_sql := pg_catalog.format('select * from %s where %s', t.rel, t.owner_filter);
      begin
        n := fluid_private.account_purge_dependents(t.rel, rows_sql, p_owner, 1);
        execute pg_catalog.format('delete from %s where %s', t.rel, t.owner_filter) using p_owner;
        get diagnostics m = row_count;
        n := n + m;
        if n > 0 then
          progressed := true; total := total + n;
          tables := tables || jsonb_build_object(t.rel::text, coalesce((tables ->> t.rel::text)::bigint, 0) + n);
        end if;
      exception when foreign_key_violation then
        blocked := t.rel::text;
      end;
    end loop;
    exit when blocked is null;
    if not progressed or pass >= 25 then
      raise exception 'account_purge_blocked' using errcode = '55000', detail = blocked;
    end if;
  end loop;

  -- Added for workspaces: the person's memberships, then their first workspace (its id is the
  -- account's id and its data went above), then their name as the creator of any other one.
  delete from public.workspace_members where user_id = p_owner;
  get diagnostics m = row_count;
  if m > 0 then
    total := total + m; tables := tables || jsonb_build_object('public.workspace_members', m);
  end if;
  delete from public.workspaces w
   where w.id = p_owner and not exists (select 1 from public.workspace_members x where x.workspace_id = w.id);
  get diagnostics m = row_count;
  if m > 0 then
    total := total + m; tables := tables || jsonb_build_object('public.workspaces', m);
  end if;
  update public.workspaces set created_by = null where created_by = p_owner;

  set constraints all immediate;
  delete from fluid_private.account_purge_transactions where xact = pg_catalog.pg_current_xact_id();
  perform pg_catalog.set_config('embel.account_purge', '', true);

  update fluid_private.account_deletion_receipts
     set state = case when state = 'completed' then state else 'data_deleted' end,
         data_deleted_at = coalesce(data_deleted_at, clock_timestamp()), deleted_rows = deleted_rows + total
   where id = r.id returning * into r;
  return jsonb_build_object('receiptId', r.id, 'deletedRows', total, 'tables', tables);
end $$;
revoke all on function public.account_deletion_purge(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_purge(uuid) to service_role;

commit;
