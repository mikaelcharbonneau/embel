-- Workspaces, part 3: choosing, creating, renaming and deleting workspaces (docs/workspaces.md).
--
-- Part 1 gave every account a first workspace whose id is the account's id; part 2 made access
-- depend on membership. This part lets a person work in several workspaces:
--
--   1. account_profiles.current_workspace_id: the workspace the person last chose. Choosing one
--      is not a profile edit, so it does not advance the profile's revision.
--   2. public.list_my_workspaces() and public.current_workspace(): the person's workspaces, and
--      the one a request acts in (the requested one when they belong to it, else the one they
--      chose, else their first, else any).
--   3. public.set_current_workspace, public.create_workspace (random id, the caller owns it, no
--      Free allowance, at most 5 owned per person) and public.rename_workspace (owner).
--   4. Deleting a workspace, resumable like deleting an account (docs/account-deletion.md):
--      public.request_workspace_deletion (owner, never the first workspace on its own), then the
--      server-only begin, purge, file listing (account_storage_objects) and complete. Receipts
--      and the accounting copy are the account deletion's, with subject_kind 'workspace'. The
--      purge loop is shared with the account purge (fluid_private.purge_owned_rows).
--   5. A new account's first workspace gets a random id. Existing accounts keep theirs, and
--      fluid_private.first_workspace() (part 2) finds the first workspace by lookup, so the old
--      function signatures keep working for new accounts. The account purge now refuses while
--      the person still owns another workspace: the server deletes those first
--      (src/server/account/deletion.ts).
--   6. public.billing_link_customer accepts any workspace (not only one whose id is an account's).
--
-- Every new function is private by default; grants are explicit.
--
-- Rollback: restore fluid_private.create_first_workspace from
-- 20261201200000_workspaces_foundation.sql, fluid_private.first_workspace from
-- 20261202100000_workspace_access.sql, public.account_deletion_purge from
-- 20261202100100_workspace_access_functions.sql, public.account_deletions_pending from
-- 20261110200000_account_deletion_and_export.sql, public.billing_link_customer from
-- 20261111100000_stripe_billing.sql and fluid_private.advance_account_profile_revision
-- from 20261110190000_baseline.sql; drop the functions created below, the columns
-- account_profiles.current_workspace_id, workspaces.deletion_requested_at and
-- account_deletion_receipts.subject_kind. Workspaces created with random ids must be deleted
-- (or their accounts) before rolling back step 5.

begin;

-- 1. The person's current workspace ---------------------------------------------------

alter table public.account_profiles
  add column current_workspace_id uuid references public.workspaces (id) on delete set null;

-- Choosing a workspace changes only current_workspace_id: the profile's revision and update
-- time stay, so an open profile editor never sees a conflict. Every other update advances them
-- as before, including one that changes nothing.
create or replace function fluid_private.advance_account_profile_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from old.owner_id or new.revision is distinct from old.revision
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '22023', message = 'invalid_profile_update';
  end if;
  if new.current_workspace_id is distinct from old.current_workspace_id
    and (new.full_name, new.time_zone, new.date_format) is not distinct from (old.full_name, old.time_zone, old.date_format)
    and new.updated_at is not distinct from old.updated_at then
    return new;
  end if;
  new.revision := old.revision + 1;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function fluid_private.advance_account_profile_revision() from public, anon, authenticated, service_role;

-- A workspace being deleted is hidden from its members at once; its data goes in the purge.
alter table public.workspaces add column deletion_requested_at timestamptz;

-- 2. Listing and choosing --------------------------------------------------------------

-- The workspaces the signed-in person belongs to, their first workspace first. "first" is the
-- workspace that receives the Free plan's monthly credits; it is deleted only with its owner.
create function public.list_my_workspaces()
returns table (id uuid, name text, role text, first boolean, member_count integer)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, m.role, w.free_allowance,
         (select count(*)::integer from public.workspace_members x where x.workspace_id = w.id)
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
   where m.user_id = (select auth.uid()) and w.deletion_requested_at is null
   order by (m.role = 'owner' and w.free_allowance) desc, w.created_at, w.id
   limit 100;
$$;
revoke all on function public.list_my_workspaces() from public, anon, service_role;
grant execute on function public.list_my_workspaces() to authenticated;

-- The workspace a request acts in: p_requested when the person belongs to it, else the one they
-- chose last, else their first workspace, else one they own, else any membership, else null.
-- The web server refuses a request whose requested workspace is not the answer, so a stale tab
-- never writes into another workspace than the one it shows.
create function public.current_workspace(p_requested uuid default null) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); v uuid;
begin
  if me is null then return null; end if;
  if p_requested is not null then
    select m.workspace_id into v
      from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
     where m.user_id = me and m.workspace_id = p_requested and w.deletion_requested_at is null;
    if v is not null then return v; end if;
  end if;
  select p.current_workspace_id into v
    from public.account_profiles p
    join public.workspace_members m on m.workspace_id = p.current_workspace_id and m.user_id = me
    join public.workspaces w on w.id = m.workspace_id and w.deletion_requested_at is null
   where p.owner_id = me;
  if v is not null then return v; end if;
  select w.id into v
    from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
   where m.user_id = me and w.deletion_requested_at is null
   order by (m.role = 'owner' and w.free_allowance) desc, (m.role = 'owner') desc, w.created_at, w.id
   limit 1;
  return v;
end $$;
revoke all on function public.current_workspace(uuid) from public, anon, service_role;
grant execute on function public.current_workspace(uuid) to authenticated;

-- Remembers the person's choice. Their profile row may not exist yet: it is created with the
-- usual defaults.
create function fluid_private.remember_workspace(p_user uuid, p_workspace uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.account_profiles (owner_id, current_workspace_id) values (p_user, p_workspace)
    on conflict (owner_id) do update set current_workspace_id = excluded.current_workspace_id
    where public.account_profiles.current_workspace_id is distinct from excluded.current_workspace_id;
$$;
revoke all on function fluid_private.remember_workspace(uuid, uuid) from public, anon, authenticated, service_role;

-- The membership of the signed-in person in a workspace that is not being deleted, or the
-- same "not found" a foreign project gets. With p_owner_only, members are refused the same way.
create function fluid_private.my_workspace_role(p_workspace uuid, p_owner_only boolean default false) returns text
language plpgsql stable security definer set search_path = '' as $$
declare r text;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select m.role into r
    from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
   where m.workspace_id = p_workspace and m.user_id = auth.uid() and w.deletion_requested_at is null;
  if r is null or (p_owner_only and r <> 'owner') then raise exception 'not_found' using errcode = 'P0002'; end if;
  return r;
end $$;
revoke all on function fluid_private.my_workspace_role(uuid, boolean) from public, anon, authenticated, service_role;

create function public.set_current_workspace(p_workspace_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  perform fluid_private.my_workspace_role(p_workspace_id);
  perform fluid_private.remember_workspace(auth.uid(), p_workspace_id);
  return p_workspace_id;
end $$;
revoke all on function public.set_current_workspace(uuid) from public, anon, service_role;
grant execute on function public.set_current_workspace(uuid) to authenticated;

-- 3. Creating and renaming ----------------------------------------------------------------

create function fluid_private.workspace_name(p_name text) returns text
language plpgsql immutable set search_path = '' as $$
declare n text := pg_catalog.btrim(p_name);
begin
  if n is null or pg_catalog.char_length(n) not between 1 and 80 or n ~ '[[:cntrl:]]' then
    raise exception 'invalid_workspace_name' using errcode = '22023';
  end if;
  return n;
end $$;
revoke all on function fluid_private.workspace_name(text) from public, anon, authenticated, service_role;

-- A new workspace with a random id, owned by the caller, without the Free plan's monthly credits
-- (those go to each person's first workspace only). It becomes the caller's current workspace.
-- A person owns at most 5 workspaces; one being deleted no longer counts.
create function public.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); v uuid := gen_random_uuid(); n text;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  n := fluid_private.workspace_name(p_name);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_workspaces:' || me::text, 0));
  if (select count(*) from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
       where m.user_id = me and m.role = 'owner' and w.deletion_requested_at is null) >= 5 then
    raise exception 'workspace_limit' using errcode = '55000';
  end if;
  insert into public.workspaces (id, name, created_by, free_allowance) values (v, n, me, false);
  insert into public.workspace_members (workspace_id, user_id, role) values (v, me, 'owner');
  perform fluid_private.remember_workspace(me, v);
  return v;
end $$;
revoke all on function public.create_workspace(text) from public, anon, service_role;
grant execute on function public.create_workspace(text) to authenticated;

create function public.rename_workspace(p_workspace_id uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  perform fluid_private.my_workspace_role(p_workspace_id, true);
  n := fluid_private.workspace_name(p_name);
  update public.workspaces set name = n, updated_at = clock_timestamp()
   where id = p_workspace_id and name is distinct from n;
  return p_workspace_id;
end $$;
revoke all on function public.rename_workspace(uuid, text) from public, anon, service_role;
grant execute on function public.rename_workspace(uuid, text) to authenticated;

-- 4. Deleting a workspace ---------------------------------------------------------------

alter table fluid_private.account_deletion_receipts
  add column subject_kind text not null default 'account'
  constraint account_deletion_receipts_subject_kind_check check (subject_kind in ('account', 'workspace'));

create function fluid_private.workspace_subject_hash(p_workspace uuid) returns text
language sql immutable set search_path = '' as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('embel.workspace-deletion.v1:' || p_workspace::text, 'UTF8')), 'hex');
$$;
revoke all on function fluid_private.workspace_subject_hash(uuid) from public, anon, authenticated, service_role;

-- Opens (or reopens) the deletion of a workspace that still exists, and hides it from its
-- members at once. The receipt names the workspace only while the deletion is unfinished.
create function fluid_private.open_workspace_deletion(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r fluid_private.account_deletion_receipts;
begin
  if p_workspace is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into r from fluid_private.account_deletion_receipts
   where pending_owner_id = p_workspace and subject_kind = 'workspace' for update;
  if found then
    update fluid_private.account_deletion_receipts set attempts = attempts + 1 where id = r.id returning * into r;
  else
    if not exists (select 1 from public.workspaces where id = p_workspace) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    insert into fluid_private.account_deletion_receipts (subject_hash, pending_owner_id, subject_kind)
      values (fluid_private.workspace_subject_hash(p_workspace), p_workspace, 'workspace')
      on conflict (subject_hash) do update set pending_owner_id = excluded.pending_owner_id, state = 'started',
        attempts = fluid_private.account_deletion_receipts.attempts + 1, completed_at = null
      returning * into r;
  end if;
  update public.workspaces set deletion_requested_at = coalesce(deletion_requested_at, clock_timestamp())
   where id = p_workspace;
  return jsonb_build_object('receiptId', r.id, 'state', r.state, 'attempts', r.attempts);
end $$;
revoke all on function fluid_private.open_workspace_deletion(uuid) from public, anon, authenticated, service_role;

-- The owner asks to delete a workspace. Its first workspace (the one with the Free allowance)
-- can only go together with the account. The server then stops its runs, cancels its plan and
-- calls the steps below. Asking again for a deletion that did not finish resumes it.
create function public.request_workspace_deletion(p_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if not exists (select 1 from public.workspace_members m
                  where m.workspace_id = p_workspace_id and m.user_id = auth.uid() and m.role = 'owner') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if (select w.free_allowance from public.workspaces w where w.id = p_workspace_id) then
    raise exception 'first_workspace' using errcode = '55000';
  end if;
  return fluid_private.open_workspace_deletion(p_workspace_id);
end $$;
revoke all on function public.request_workspace_deletion(uuid) from public, anon, service_role;
grant execute on function public.request_workspace_deletion(uuid) to authenticated;

-- Server only: opens or resumes a workspace's deletion (account deletion and the clean-up job).
create function public.workspace_deletion_begin(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  return fluid_private.open_workspace_deletion(p_workspace);
end $$;
revoke all on function public.workspace_deletion_begin(uuid) from public, anon, authenticated;
grant execute on function public.workspace_deletion_begin(uuid) to service_role;

-- The purge loop shared by account and workspace deletion. Copies the accounting amounts of
-- p_owner's credit entries, runs and costed legacy jobs into deleted_account_usage under
-- p_receipt, then deletes every row whose owner column is p_owner in the app's schemas, with
-- the rows of tables without an owner column that point at them, in passes (a delete refused by
-- a foreign key waits for its children). With p_workspace_only, only owner_id counts (not
-- auth_user_id), and tables whose owner_id refers to auth.users (records about a person) are
-- left alone. The caller holds the generation locks and the receipt, and ends the purge with
-- fluid_private.finish_purge() once it has cleared anything else inside it.
create function fluid_private.purge_owned_rows(p_owner uuid, p_receipt uuid, p_workspace_only boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record; n bigint; m bigint; total bigint := 0; pass integer := 0; blocked text; progressed boolean;
  rows_sql text; tables jsonb := '{}'::jsonb;
begin
  insert into fluid_private.deleted_account_usage (receipt_id, source, kind, status, credits, cost_microusd, occurred_at)
    select p_receipt, 'credit_entry', e.kind, null, e.delta, 0, e.created_at from public.credit_entries e where e.owner_id = p_owner;
  insert into fluid_private.deleted_account_usage (receipt_id, source, kind, status, credits, cost_microusd, occurred_at, finished_at)
    select p_receipt, 'generation_run', g.kind, g.status, g.credits,
           coalesce((select sum(o.cost_microusd) from public.generation_outputs o where o.run_id = g.id), 0), g.created_at, g.finished_at
      from public.generation_runs g where g.owner_id = p_owner;
  insert into fluid_private.deleted_account_usage (receipt_id, source, kind, status, credits, cost_microusd, occurred_at, finished_at)
    select p_receipt, 'legacy_job', pg_catalog.left(j.operation, 100), j.state, null, j.actual_cost_microusd, j.created_at, j.finished_at
      from public.jobs j where j.owner_id = p_owner and j.actual_cost_microusd > 0;

  perform pg_catalog.set_config('embel.account_purge', p_owner::text, true);
  insert into fluid_private.account_purge_transactions (xact, subject_id) values (pg_catalog.pg_current_xact_id(), p_owner);
  -- Tables that refer to each other in a loop are emptied with the loop's deferrable foreign key
  -- checked at the end; SET CONSTRAINTS ALL IMMEDIATE below runs those checks before returning.
  set constraints all deferred;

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
         and (not p_workspace_only or (
               a.attname = 'owner_id'
               and not exists (
                 select 1 from pg_catalog.pg_constraint fk
                  where fk.conrelid = c.oid and fk.contype = 'f' and fk.confrelid = 'auth.users'::regclass
                    and fk.conkey = array[a.attnum])))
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

  return jsonb_build_object('deletedRows', total, 'tables', tables);
end $$;
revoke all on function fluid_private.purge_owned_rows(uuid, uuid, boolean) from public, anon, authenticated, service_role;

-- Ends a purge: the postponed foreign key checks run (a purge that left a dangling reference
-- fails and rolls back), and the history triggers refuse deletes again.
create function fluid_private.finish_purge() returns void
language plpgsql security definer set search_path = '' as $$
begin
  set constraints all immediate;
  delete from fluid_private.account_purge_transactions where xact = pg_catalog.pg_current_xact_id();
  perform pg_catalog.set_config('embel.account_purge', '', true);
end $$;
revoke all on function fluid_private.finish_purge() from public, anon, authenticated, service_role;

-- Server only: deletes every row of the workspace in one transaction, after copying the
-- accounting amounts. It takes the workspace's generation lock, as start_generation does, so no
-- run is admitted mid-purge. Safe to repeat.
create function public.workspace_deletion_purge(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r fluid_private.account_deletion_receipts; result jsonb;
begin
  if p_workspace is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into r from fluid_private.account_deletion_receipts
   where pending_owner_id = p_workspace and subject_kind = 'workspace' for update;
  if not found then raise exception 'deletion_not_started' using errcode = 'P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_workspace::text, 0));
  result := fluid_private.purge_owned_rows(p_workspace, r.id, true);
  perform fluid_private.finish_purge();
  update fluid_private.account_deletion_receipts
     set state = case when state = 'completed' then state else 'data_deleted' end,
         data_deleted_at = coalesce(data_deleted_at, clock_timestamp()),
         deleted_rows = deleted_rows + (result ->> 'deletedRows')::bigint
   where id = r.id returning * into r;
  return result || jsonb_build_object('receiptId', r.id);
end $$;
revoke all on function public.workspace_deletion_purge(uuid) from public, anon, authenticated;
grant execute on function public.workspace_deletion_purge(uuid) to service_role;

-- Server only, once its rows and files are gone: deletes the workspace itself (its memberships
-- follow; profiles that chose it forget it) and closes the receipt, which then forgets the id.
create function public.workspace_deletion_complete(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r fluid_private.account_deletion_receipts;
begin
  if p_workspace is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into r from fluid_private.account_deletion_receipts
   where pending_owner_id = p_workspace and subject_kind = 'workspace' for update;
  if not found then
    select * into r from fluid_private.account_deletion_receipts
     where subject_hash = fluid_private.workspace_subject_hash(p_workspace);
    if found and r.state = 'completed' then return jsonb_build_object('receiptId', r.id, 'state', r.state); end if;
    raise exception 'deletion_not_started' using errcode = 'P0002';
  end if;
  if r.state <> 'data_deleted' then raise exception 'data_not_deleted' using errcode = '55000'; end if;
  delete from public.workspaces where id = p_workspace;
  update fluid_private.account_deletion_receipts
     set state = 'completed', pending_owner_id = null, completed_at = clock_timestamp()
   where id = r.id returning * into r;
  return jsonb_build_object('receiptId', r.id, 'state', r.state);
end $$;
revoke all on function public.workspace_deletion_complete(uuid) from public, anon, authenticated;
grant execute on function public.workspace_deletion_complete(uuid) to service_role;

-- Unfinished workspace deletions older than p_min_age, for the clean-up job to finish.
create function public.workspace_deletions_pending(p_min_age interval default interval '15 minutes', p_limit integer default 20)
returns table (workspace_id uuid, state text)
language sql stable security definer set search_path = '' as $$
  select r.pending_owner_id, r.state
    from fluid_private.account_deletion_receipts r
   where r.subject_kind = 'workspace' and r.pending_owner_id is not null
     and r.requested_at < clock_timestamp() - p_min_age
   order by r.requested_at
   limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
revoke all on function public.workspace_deletions_pending(interval, integer) from public, anon, authenticated;
grant execute on function public.workspace_deletions_pending(interval, integer) to service_role;

-- Server only: the workspaces an account owns other than a first workspace whose id is the
-- account's own (the account purge removes that one), with their member counts. Deleting the
-- account deletes these first; it is refused while one of them has other members.
create function public.account_owned_workspaces(p_owner uuid)
returns table (workspace_id uuid, member_count integer)
language sql stable security definer set search_path = '' as $$
  select w.id, (select count(*)::integer from public.workspace_members x where x.workspace_id = w.id)
    from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
   where m.user_id = p_owner and m.role = 'owner' and w.id <> p_owner
   order by w.created_at, w.id;
$$;
revoke all on function public.account_owned_workspaces(uuid) from public, anon, authenticated;
grant execute on function public.account_owned_workspaces(uuid) to service_role;

-- Account deletions only: a workspace's pending receipt is finished by workspace_deletions_pending.
create or replace function public.account_deletions_pending(p_min_age interval default interval '15 minutes', p_limit integer default 20)
returns table (owner_id uuid, state text, auth_user_exists boolean)
language sql stable security definer set search_path = '' as $$
  select r.pending_owner_id, r.state, exists (select 1 from auth.users u where u.id = r.pending_owner_id)
    from fluid_private.account_deletion_receipts r
   where r.subject_kind = 'account' and r.pending_owner_id is not null and r.requested_at < clock_timestamp() - p_min_age
   order by r.requested_at
   limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
revoke all on function public.account_deletions_pending(interval, integer) from public, anon, authenticated;
grant execute on function public.account_deletions_pending(interval, integer) to service_role;

-- The account purge of 20261202100100_workspace_access_functions.sql (part 2), with its loop
-- moved into fluid_private.purge_owned_rows and one new guard: the person's other workspaces
-- must be gone first. Their first workspace is purged here only when its id is the account's.
create or replace function public.account_deletion_purge(p_owner uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r fluid_private.account_deletion_receipts; m bigint; total bigint; tables jsonb; result jsonb;
begin
  if p_owner is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into r from fluid_private.account_deletion_receipts
   where pending_owner_id = p_owner and subject_kind = 'account' for update;
  if not found then raise exception 'deletion_not_started' using errcode = 'P0002'; end if;
  if exists (select 1 from public.workspace_members x where x.user_id = p_owner and x.role = 'owner' and x.workspace_id <> p_owner) then
    raise exception 'workspaces_remaining' using errcode = '55000';
  end if;
  -- The same locks start_generation takes, in the same order (the person's, then their first
  -- workspace's): no run can be admitted mid-purge, in any workspace.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation_person:' || p_owner::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_owner::text, 0));

  result := fluid_private.purge_owned_rows(p_owner, r.id, false);
  total := (result ->> 'deletedRows')::bigint;
  tables := result -> 'tables';

  -- The person's memberships, then their first workspace when its id is the account's (its data
  -- went above), then their name as the creator of any other workspace.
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
  -- Their name as who started a run or created a brand in a workspace that stays (part 2). The
  -- brand lifecycle guard lets this purge clear it on a brand in the trash.
  update public.generation_runs set requested_by = null where requested_by = p_owner;
  update public.projects set created_by = null where created_by = p_owner;
  perform fluid_private.finish_purge();

  update fluid_private.account_deletion_receipts
     set state = case when state = 'completed' then state else 'data_deleted' end,
         data_deleted_at = coalesce(data_deleted_at, clock_timestamp()), deleted_rows = deleted_rows + total
   where id = r.id returning * into r;
  return jsonb_build_object('receiptId', r.id, 'deletedRows', total, 'tables', tables);
end $$;
revoke all on function public.account_deletion_purge(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_purge(uuid) to service_role;

-- 5. A new account's first workspace gets a random id ---------------------------------------

-- Returns the person's first workspace, creating it when they have none. Existing first
-- workspaces (with the account's own id) are kept as they are.
create or replace function fluid_private.create_first_workspace(p_user uuid, p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select w.id into v
    from public.workspaces w join public.workspace_members m on m.workspace_id = w.id
   where m.user_id = p_user and m.role = 'owner' and w.free_allowance
   order by w.created_at, w.id limit 1;
  if v is not null then return v; end if;
  v := gen_random_uuid();
  insert into public.workspaces (id, name, created_by, free_allowance)
    values (v, p_name, p_user, not exists (select 1 from fluid_private.free_allowance_claims c where c.user_id = p_user));
  insert into public.workspace_members (workspace_id, user_id, role) values (v, p_user, 'owner');
  insert into fluid_private.free_allowance_claims (user_id, workspace_id) values (p_user, v)
    on conflict (user_id) do nothing;
  return v;
end $$;
revoke all on function fluid_private.create_first_workspace(uuid, text) from public, anon, authenticated, service_role;

-- The function signatures without p_workspace_id act on the person's first workspace
-- (fluid_private.first_workspace, part 2). Part 2 took its id to be the account's; it is now
-- found by lookup: the workspace with the Free allowance the person created, while they belong
-- to it. Existing accounts get the same answer as before (their own id); a new account gets
-- its random-id first workspace. Otherwise, as before, the nil uuid (never a workspace's id),
-- and null when signed out.
create or replace function fluid_private.first_workspace() returns uuid
language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then null
    else coalesce(
      (select w.id from public.workspaces w
         join public.workspace_members m on m.workspace_id = w.id and m.user_id = auth.uid()
        where w.free_allowance and w.created_by = auth.uid()
        order by (w.id = auth.uid()) desc, w.created_at, w.id
        limit 1),
      '00000000-0000-0000-0000-000000000000'::uuid) end
$$;
revoke all on function fluid_private.first_workspace() from public, anon, authenticated, service_role;

-- The Stripe customer belongs to the workspace that pays (billing checkout acts for the request's
-- workspace, owner only). The body of 20261111100000_stripe_billing.sql, checking that the
-- workspace exists instead of an account with that id.
create or replace function public.billing_link_customer(p_owner uuid, p_customer text) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if p_owner is null or p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]{1,250}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.workspaces where id = p_owner) then raise exception 'not_found' using errcode = 'P0002'; end if;
  insert into fluid_private.billing_customers (owner_id, stripe_customer_id) values (p_owner, p_customer)
    on conflict (owner_id) do nothing;
  select stripe_customer_id into strict c from fluid_private.billing_customers where owner_id = p_owner;
  return c;
end $$;
revoke all on function public.billing_link_customer(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_link_customer(uuid, text) to service_role;

commit;
