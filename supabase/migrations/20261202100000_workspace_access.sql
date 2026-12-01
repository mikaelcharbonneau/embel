-- Workspaces, part 2: membership decides access (docs/workspaces.md). Nothing visible changes.
--
-- After part 1 every account has a first workspace whose id is the account's id, and the
-- data of a workspace (owner_id) points at public.workspaces. Access rules and functions
-- still compared owner_id with auth.uid(), so only that one person could reach it. From
-- here on, being a member of a workspace (public.workspace_members) is what gives access to
-- its data. Today every workspace has exactly one member, its owner, whose id is the
-- workspace's id, so everyone keeps exactly the access they had.
--
-- This migration is the reviewed, hand-written half:
--
--   1. Membership helpers in fluid_private (below). Policies and functions call these
--      instead of comparing owner_id with auth.uid().
--   2. Who did it: generation_runs.requested_by (the person who started a run) and
--      projects.created_by (the person who created a brand). Both are empty for older rows
--      and are cleared by the account purge.
--   3. The shared write lanes (the restricted logins the web server writes Home, Identity
--      and Logo data with) remember which workspace a request was issued for:
--      workspace_id on their request and context tables.
--   4. Storage: a member can read and attach a workspace's files. Files are still uploaded
--      by a person (storage.objects.owner_id is the uploader).
--   5. start_generation: credits, idempotency, the cost caps and the one-run-per-brand rule
--      work per workspace (the brand's); the per-step daily limit counts the person's runs
--      in all their workspaces. It takes the person's lock first, then the workspace's.
--   6. The brand lifecycle guard lets the account purge clear created_by on a brand in the
--      trash; the purge itself is replaced in the generated migration.
--
-- The generated half, 20261202100100_workspace_access_functions.sql, is written by
-- scripts/db/workspace-convert.mjs from the reviewed table scripts/db/workspace-functions.mjs:
-- the row-level security policies of workspace tables, and every function that used
-- auth.uid() as the owner of data (about 100), converted to the helpers.
--
-- Rollback (only while every workspace still has a single member whose id is its own): a new
-- migration that re-runs the previous definition of each function the two migrations
-- replace (the generated file lists them; build the schema from the migrations before this
-- one, as scripts/db/workspace-convert.mjs does, and print pg_get_functiondef of each), puts
-- the policies back to owner_id = (select auth.uid()) and the two Storage policies below to
-- v.owner_id = (select auth.uid()), drops the overloads that take p_workspace_id, the
-- helpers, the constraint workspaces_id_not_nil, the four workspace_id columns,
-- generation_runs.requested_by and projects.created_by, and recreates the trigger
-- project_lifecycle_change without its WHEN condition. Then drop the second hash of each
-- pinned lane function from the server's qualification lists.

begin;

-- 1. Membership helpers ---------------------------------------------------------------
-- All are SECURITY DEFINER (workspace_members is not readable by any API role) and STABLE.

-- The workspaces the signed-in person belongs to. Row-level security policies call it
-- wrapped in a scalar subquery, so it runs once per statement; like
-- fluid_private.shared_http_customer_storage_live, which policies also call, authenticated
-- may execute it and nobody else.
create function fluid_private.member_workspace_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(m.workspace_id order by m.workspace_id), '{}'::uuid[])
    from public.workspace_members m
   where m.user_id = auth.uid()
$$;
revoke all on function fluid_private.member_workspace_ids() from public, anon, authenticated, service_role;
grant execute on function fluid_private.member_workspace_ids() to authenticated;

-- Whether a given person belongs to a workspace (as its owner, when asked). The shared
-- write lanes use it with the person their verified request names.
create function fluid_private.person_is_member(p_person uuid, p_workspace uuid, p_owner_only boolean default false)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
     where m.workspace_id = p_workspace and m.user_id = p_person
       and (not coalesce(p_owner_only, false) or m.role = 'owner'))
$$;
revoke all on function fluid_private.person_is_member(uuid, uuid, boolean) from public, anon, authenticated, service_role;

-- Whether the signed-in person belongs to a workspace. The Identity writer login calls it
-- (prepare_identity_transaction, commit_identity_transaction).
create function fluid_private.is_member(p_workspace uuid, p_owner_only boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select fluid_private.person_is_member(auth.uid(), p_workspace, p_owner_only)
$$;
revoke all on function fluid_private.is_member(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function fluid_private.is_member(uuid, boolean) to fluid_identity_writer_definer_v1;

-- The workspace when the signed-in person belongs to it (as its owner, when asked).
-- Otherwise the error every function raises today for a brand that is not yours.
create function fluid_private.require_member(p_workspace uuid, p_owner_only boolean default false) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_workspace is null or not fluid_private.is_member(p_workspace, p_owner_only) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return p_workspace;
end $$;
revoke all on function fluid_private.require_member(uuid, boolean) from public, anon, authenticated, service_role;

-- The signed-in person's first workspace (its id is their account id), while they belong to
-- it. Functions tied to no brand act on it when no workspace is named, as they did before
-- workspaces existed. For a signed-in person who does not belong to it (an account being
-- deleted, or one whose first workspace was handed to someone else) it is the nil uuid,
-- which is never a workspace's id: nothing is found and nothing can be written there, the
-- same answers such a session gets today. Null when nobody is signed in.
alter table public.workspaces add constraint workspaces_id_not_nil
  check (id <> '00000000-0000-0000-0000-000000000000'::uuid);

create function fluid_private.first_workspace() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when fluid_private.is_member(auth.uid()) then auth.uid()
              when auth.uid() is not null then '00000000-0000-0000-0000-000000000000'::uuid end
$$;
revoke all on function fluid_private.first_workspace() from public, anon, authenticated, service_role;

-- The workspace of a brand, design asset, job or generation run, when the signed-in person
-- belongs to it; null otherwise. Converted functions act in
--   coalesce(fluid_private.member_project_owner(p_project_id), fluid_private.first_workspace())
-- that is, in the row's workspace for a member and, for anyone else, in their own first
-- workspace as before, where the row is not found: the same "not found" as today.
create function fluid_private.member_project_owner(p_project uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.owner_id from public.projects p
    join public.workspace_members m on m.workspace_id = p.owner_id and m.user_id = auth.uid()
   where p.id = p_project
$$;
revoke all on function fluid_private.member_project_owner(uuid) from public, anon, authenticated, service_role;

create function fluid_private.member_asset_owner(p_asset uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.owner_id from public.assets a
    join public.workspace_members m on m.workspace_id = a.owner_id and m.user_id = auth.uid()
   where a.id = p_asset
$$;
revoke all on function fluid_private.member_asset_owner(uuid) from public, anon, authenticated, service_role;

create function fluid_private.member_job_owner(p_job uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select j.owner_id from public.jobs j
    join public.workspace_members m on m.workspace_id = j.owner_id and m.user_id = auth.uid()
   where j.id = p_job
$$;
revoke all on function fluid_private.member_job_owner(uuid) from public, anon, authenticated, service_role;

create function fluid_private.member_run_owner(p_run uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select r.owner_id from public.generation_runs r
    join public.workspace_members m on m.workspace_id = r.owner_id and m.user_id = auth.uid()
   where r.id = p_run
$$;
revoke all on function fluid_private.member_run_owner(uuid) from public, anon, authenticated, service_role;

-- 2. Who started a run, who created a brand ----------------------------------------------
-- References to auth.users without cascade, like workspaces.created_by: the account purge
-- clears them before the account is deleted.

alter table public.generation_runs add column requested_by uuid references auth.users (id);
-- The per-person daily limit in start_generation.
create index generation_runs_person_day on public.generation_runs (requested_by, kind, created_at)
  where requested_by is not null;

alter table public.projects add column created_by uuid references auth.users (id);
create index projects_created_by on public.projects (created_by) where created_by is not null;

-- 3. The workspace of a shared write lane's request -------------------------------------
-- owner_id stays the person whose verified session issued the request; workspace_id is the
-- workspace the request acts in. Empty for requests issued before this migration, which
-- act in the person's first workspace. A request is short-lived; deleting its workspace
-- deletes it. The context rows exist only inside the transaction that redeemed a request.

alter table fluid_private.shared_http_requests
  add column workspace_id uuid references public.workspaces (id) on delete cascade;
alter table fluid_private.shared_http_contexts add column workspace_id uuid;
alter table fluid_private.shared_logo_http_requests
  add column workspace_id uuid references public.workspaces (id) on delete cascade;
alter table fluid_private.shared_logo_http_contexts add column workspace_id uuid;

-- 4. Storage ----------------------------------------------------------------------------
-- A design asset's file can be read, and attached to its version, by any member of the
-- version's workspace. The uploader stays a person (owner_id is set by Storage from the
-- JWT's sub). The staging policies are unchanged: fluid_private.owner_staging_object_allowed
-- now checks membership of the path's workspace (generated migration). The restrictive
-- policies embel_shared_customer_storage_live and embel_shared_legacy_storage_registry_fence
-- stay per person.

alter policy fluid_asset_insert on storage.objects
  with check ((bucket_id = 'fluid-assets'::text) and (owner_id = ((select auth.uid()))::text)
    and (exists (select 1 from public.asset_versions v
                  where v.storage_path = objects.name
                    and v.owner_id = any ((select fluid_private.member_workspace_ids())::uuid[]))));

alter policy fluid_asset_read on storage.objects
  using ((bucket_id = 'fluid-assets'::text)
    and (exists (select 1 from public.asset_versions v
                  where v.storage_path = objects.name
                    and v.owner_id = any ((select fluid_private.member_workspace_ids())::uuid[]))));

-- 5. start_generation ---------------------------------------------------------------------
-- The body of 20261123110000_free_plan_daily_cost_cap.sql with these changes, marked below:
--   - the workspace is the brand's (o); a person who does not belong to it acts in their
--     own first workspace, where the brand is not found, exactly as before;
--   - the person's lock, then the workspace's lock, always in this order (docs/workspaces.md:
--     otherwise two workspaces could each admit a run past the person's daily limit);
--   - the daily limit counts the runs the person started in any workspace;
--   - the run records who started it (requested_by).
-- Credits, idempotency keys, the Free plan's cap, ensure_credit_period and the overdue-run
-- sweep stay per workspace, as they were per account.

create or replace function public.start_generation(p_project_id uuid, p_kind text, p_idempotency_key text, p_input jsonb default '{}'::jsonb)
returns public.generation_runs
language plpgsql security definer set search_path = '' as $_$
declare me uuid := auth.uid(); o uuid; k fluid_private.generation_kinds; r public.generation_runs; s fluid_private.engine_settings;
  today integer; spent bigint; spent_free bigint; a public.credit_accounts;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_project_id is null or p_kind is null or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
     or p_input is null or jsonb_typeof(p_input) <> 'object' or pg_column_size(p_input) > 65536 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Changed: the person's admissions are serialized first (daily limits), then the
  -- workspace's (balances, one run per brand), so neither can race.
  perform pg_advisory_xact_lock(hashtextextended('embel_generation_person:' || me::text, 0));
  o := coalesce(fluid_private.member_project_owner(p_project_id), fluid_private.first_workspace());
  if o is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended('embel_generation:' || o::text, 0));
  select * into r from public.generation_runs where owner_id = o and idempotency_key = p_idempotency_key;
  if found then
    if r.project_id <> p_project_id or r.kind <> p_kind then raise exception 'idempotency_conflict' using errcode = '23505'; end if;
    return r;
  end if;
  if not exists (select 1 from public.projects where id = p_project_id and owner_id = o and deleted_at is null and deletion_requested_at is null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into k from fluid_private.generation_kinds where kind = p_kind;
  if not found or not k.enabled then raise exception 'generation_unavailable' using errcode = '55000'; end if;
  select * into strict s from fluid_private.engine_settings where id;
  if s.paused then raise exception 'generation_paused' using errcode = '55000'; end if;
  perform fluid_private.expire_overdue_generation_runs(o);
  if exists (select 1 from public.generation_runs where project_id = p_project_id and kind = p_kind and status in ('queued', 'running')) then
    raise exception 'generation_active' using errcode = 'PT409';
  end if;
  -- Changed: the person's runs of this kind in the past day, in every workspace. Runs from
  -- before workspaces have no requested_by; they were all the account's own, in its first
  -- workspace (owner_id = the person's id), and age out of this count a day after release.
  select (select count(*) from public.generation_runs g
           where g.requested_by = me and g.kind = p_kind and g.created_at > now() - interval '1 day')
       + (select count(*) from public.generation_runs g
           where g.requested_by is null and g.owner_id = me and g.kind = p_kind and g.created_at > now() - interval '1 day')
    into today;
  if today >= k.max_per_day then raise exception 'daily_limit' using errcode = 'PT429'; end if;
  -- Spend of the past day, including accounts deleted since (their outputs are gone,
  -- the purge kept each run's cost in deleted_account_usage).
  select coalesce((select sum(o2.cost_microusd) from public.generation_outputs o2 where o2.created_at > now() - interval '1 day'), 0)
       + coalesce((select sum(d.cost_microusd) from fluid_private.deleted_account_usage d
                    where d.source = 'generation_run' and d.occurred_at > now() - interval '1 day'), 0)
    into spent;
  if spent >= s.global_daily_cost_cap_microusd then
    raise exception 'generation_paused' using errcode = '55000', detail = 'cost_cap';
  end if;
  a := fluid_private.ensure_credit_period(o);
  if a.plan_id = 'free' then
    -- What accounts without a paid plan spent in the past day. Deleted accounts count here:
    -- their plan is no longer known, and sign up, spend, delete is a Free pattern.
    select coalesce((select sum(o2.cost_microusd) from public.generation_outputs o2
                      where o2.created_at > now() - interval '1 day'
                        and not exists (select 1 from public.credit_accounts ca
                                         where ca.owner_id = o2.owner_id and ca.plan_id <> 'free')), 0)
         + coalesce((select sum(d.cost_microusd) from fluid_private.deleted_account_usage d
                      where d.source = 'generation_run' and d.occurred_at > now() - interval '1 day'), 0)
      into spent_free;
    if spent_free >= s.free_daily_cost_cap_microusd then
      raise exception 'generation_paused' using errcode = '55000', detail = 'free_cost_cap';
    end if;
  end if;
  if k.credits > 0 and fluid_private.credit_balance(o) < k.credits then
    raise exception 'insufficient_credits' using errcode = 'PT402';
  end if;
  -- Changed: the run records who started it.
  insert into public.generation_runs (owner_id, requested_by, project_id, kind, idempotency_key, input, credits)
    values (o, me, p_project_id, p_kind, p_idempotency_key, p_input, k.credits) returning * into r;
  if k.credits > 0 then
    insert into public.credit_entries (owner_id, delta, kind, run_id) values (o, -k.credits, 'charge', r.id);
  end if;
  return r;
end $_$;
revoke all on function public.start_generation(uuid, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.start_generation(uuid, text, text, jsonb) to authenticated;

-- 6. The account purge may clear created_by on a brand in the trash -------------------------
-- fluid_private.guard_project_lifecycle_change refuses every change to a brand in the trash.
-- The purge must still clear created_by on the brands the deleted person created in other
-- people's workspaces. The trigger skips the guard for exactly that update inside the
-- purge's own transaction (the same test as the history triggers' purge exception in
-- 20261110200000_account_deletion_and_export.sql); the guard's body is unchanged.

drop trigger project_lifecycle_change on public.projects;
create trigger project_lifecycle_change before update on public.projects for each row
  when (not (old.created_by is not null and new.created_by is null
             and (to_jsonb(new.*) - 'created_by') = (to_jsonb(old.*) - 'created_by')
             and (case when coalesce(pg_catalog.current_setting('embel.account_purge', true), '') = '' then false
                       else fluid_private.account_purge_active() end)))
  execute function fluid_private.guard_project_lifecycle_change();

-- 7. Retired API-text worker records belong to their brand's workspace ------------------------
-- fluid_private.api_text_dispatches carries a project_id and a composite key into public.jobs:
-- brand data, not a person's. Its owner pointed at auth.users, so a brand with such records
-- could not move to another workspace and a workspace's deletion would skip them. It now
-- points at public.workspaces with the same cascade it had (every existing row names a first
-- workspace, whose id is the account's id).

do $$
declare missing bigint;
begin
  select count(*) into missing from fluid_private.api_text_dispatches d
   where not exists (select 1 from public.workspaces w where w.id = d.owner_id);
  if missing > 0 then
    raise exception 'workspace access: % api_text_dispatches rows whose owner has no workspace', missing;
  end if;
end $$;
alter table fluid_private.api_text_dispatches drop constraint api_text_dispatches_owner_id_fkey;
alter table fluid_private.api_text_dispatches add constraint api_text_dispatches_owner_id_fkey
  foreign key (owner_id) references public.workspaces (id) on delete cascade;

commit;
