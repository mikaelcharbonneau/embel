-- Workspaces, part 6: transferring a workspace, and the account-deletion rule (docs/workspaces.md,
-- docs/account-deletion.md).
--
--   1. public.transfer_workspace_ownership: the owner hands the workspace to someone who is
--      already a member. Afterwards there is exactly one owner and the old owner stays a
--      member. The new owner may own at most 5 workspaces. A first workspace (the one receiving
--      the Free plan's monthly credits) stops receiving them: those go to each person's own first
--      workspace, once ever (owner decision, December 1).
--      public.workspace_transfer_candidates lists the members the owner can choose from.
--   2. public.account_deletion_blockers (server only): the workspaces a person owns that other
--      people belong to, their first workspace included. Deleting the account is refused while
--      there is one (owner decision, December 1): they transfer it or remove the members first.
--      account_deletion_begin and account_deletion_purge refuse too (workspace_has_members), so a
--      deletion resumed later by the clean-up job cannot purge a workspace someone joined.
--   3. A first workspace whose id is the account's own (every account from before December 2)
--      may have been handed to someone else. The account purge then keeps it, with its data and
--      its new owner, and deletes only the person's own records (profile, memberships, export
--      requests, sign-in and worker principals): fluid_private.person_owned_tables and
--      fluid_private.purge_person_rows. public.account_first_workspace_kept tells the server, so
--      it neither stops that workspace's work, cancels its plan nor deletes its files.
--
--   4. "Download my data" covers the person's own records and the workspaces they own, not those
--      they only belong to (owner decision, December 1). public.account_export_person_tables names
--      the export's tables that are about the person; every other one is read for the workspaces
--      the person owns (src/server/account/export.ts). A first workspace handed to someone else is
--      no longer exported with its former owner's data.
--
-- Rollback: drop the functions created below; restore public.account_deletion_begin from
-- 20261110200000_account_deletion_and_export.sql and public.account_deletion_purge from
-- 20261202130000_workspace_invitations.sql.

begin;

-- 1. Transfer ---------------------------------------------------------------------------

-- The members of a workspace its owner can hand it to, with what the owner may see of them
-- (members see each other's names and emails). Anyone else is told the workspace is not found.
create function public.workspace_transfer_candidates(p_workspace_id uuid)
returns table (user_id uuid, email text, full_name text, joined_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if not exists (select 1 from public.workspace_members x join public.workspaces y on y.id = x.workspace_id
                  where x.workspace_id = p_workspace_id and x.user_id = me and x.role = 'owner'
                    and y.deletion_requested_at is null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return query
    select m.user_id, u.email::text, p.full_name, m.created_at
      from public.workspace_members m
      join auth.users u on u.id = m.user_id
      left join public.account_profiles p on p.owner_id = m.user_id
     where m.workspace_id = p_workspace_id and m.role = 'member'
     order by m.created_at, m.user_id
     limit 1000;
end $$;
revoke all on function public.workspace_transfer_candidates(uuid) from public, anon, service_role;
grant execute on function public.workspace_transfer_candidates(uuid) to authenticated;

-- Makes p_new_owner, already a member, the owner of the caller's workspace. The caller stays a
-- member. Serialized with every other change of this workspace's owner (the workspace row) and
-- with the new owner creating a workspace (the lock create_workspace takes for them).
create function public.transfer_workspace_ownership(p_workspace_id uuid, p_new_owner uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); w public.workspaces; owned integer;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_workspace_id is null or p_new_owner is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into w from public.workspaces where id = p_workspace_id and deletion_requested_at is null for update;
  if not found or not exists (select 1 from public.workspace_members x
                               where x.workspace_id = p_workspace_id and x.user_id = me and x.role = 'owner') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_new_owner = me or not exists (select 1 from public.workspace_members x
                                      where x.workspace_id = p_workspace_id and x.user_id = p_new_owner and x.role = 'member') then
    raise exception 'transfer_member_required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_workspaces:' || p_new_owner::text, 0));
  -- The limit create_workspace applies: a workspace being deleted no longer counts.
  select count(*) into owned from public.workspace_members x join public.workspaces y on y.id = x.workspace_id
   where x.user_id = p_new_owner and x.role = 'owner' and y.deletion_requested_at is null;
  if owned >= 5 then raise exception 'transfer_owner_limit' using errcode = '55000'; end if;

  -- One owner at every moment: the old owner steps down, then the new one steps up.
  update public.workspace_members set role = 'member' where workspace_id = p_workspace_id and user_id = me;
  update public.workspace_members set role = 'owner' where workspace_id = p_workspace_id and user_id = p_new_owner;
  update public.workspaces set free_allowance = false, updated_at = clock_timestamp()
   where id = p_workspace_id and free_allowance;
  return jsonb_build_object('workspaceId', w.id, 'ownerId', p_new_owner, 'previousOwnerId', me,
                            'freeAllowanceEnded', w.free_allowance);
end $$;
revoke all on function public.transfer_workspace_ownership(uuid, uuid) from public, anon, service_role;
grant execute on function public.transfer_workspace_ownership(uuid, uuid) to authenticated;

-- 2. What blocks deleting an account -------------------------------------------------------

-- Server only: the workspaces p_owner owns that someone else belongs to (one already being
-- deleted is on its way out, and the account deletion finishes it).
create function public.account_deletion_blockers(p_owner uuid)
returns table (workspace_id uuid, name text, member_count integer)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, (select count(*)::integer from public.workspace_members x where x.workspace_id = w.id)
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
   where m.user_id = p_owner and m.role = 'owner' and w.deletion_requested_at is null
     and exists (select 1 from public.workspace_members x where x.workspace_id = w.id and x.user_id <> p_owner)
   order by w.created_at, w.id;
$$;
revoke all on function public.account_deletion_blockers(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_blockers(uuid) to service_role;

-- 3. The account-deletion rule in the database ---------------------------------------------

-- Opens (or resumes) an account deletion, as before (20261110200000), except that it is refused
-- while the person owns a workspace someone else belongs to, and it only looks at account
-- receipts (part 3 keeps workspace deletions in the same table).
create or replace function public.account_deletion_begin(p_owner uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r fluid_private.account_deletion_receipts;
begin
  if p_owner is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  if exists (select 1 from public.account_deletion_blockers(p_owner)) then
    raise exception 'workspace_has_members' using errcode = '55000';
  end if;
  select * into r from fluid_private.account_deletion_receipts
   where pending_owner_id = p_owner and subject_kind = 'account' for update;
  if found then
    update fluid_private.account_deletion_receipts set attempts = attempts + 1 where id = r.id returning * into r;
  else
    if not exists (select 1 from auth.users where id = p_owner) then raise exception 'not_found' using errcode = 'P0002'; end if;
    insert into fluid_private.account_deletion_receipts (subject_hash, pending_owner_id)
      values (fluid_private.account_subject_hash(p_owner), p_owner)
      on conflict (subject_hash) do update set pending_owner_id = excluded.pending_owner_id, state = 'started',
        attempts = fluid_private.account_deletion_receipts.attempts + 1, completed_at = null
      returning * into r;
  end if;
  return jsonb_build_object('receiptId', r.id, 'state', r.state, 'attempts', r.attempts);
end $$;
revoke all on function public.account_deletion_begin(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_begin(uuid) to service_role;

-- Workspace tables: a uuid project_id, or an owner_id that refers to public.workspaces or, through
-- a foreign key, to another workspace table. Every other table with an owner_id or auth_user_id
-- column is about a person.
create function fluid_private.person_owned_tables() returns setof regclass
language sql stable security definer set search_path = '' as $$
  with recursive workspace_tables(rel) as (
    select c.oid from pg_catalog.pg_class c
     where c.relnamespace in ('public'::regnamespace, 'fluid_private'::regnamespace) and c.relkind in ('r', 'p')
       and (exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attname = 'project_id'
                       and a.atttypid = 'uuid'::regtype and not a.attisdropped)
            or exists (select 1 from pg_catalog.pg_constraint k join pg_catalog.pg_attribute a
                         on a.attrelid = k.conrelid and a.attnum = any (k.conkey) and a.attname = 'owner_id'
                        where k.conrelid = c.oid and k.contype = 'f' and k.confrelid = 'public.workspaces'::regclass))
    union
    select k.conrelid from pg_catalog.pg_constraint k
      join workspace_tables w on w.rel = k.confrelid
      join pg_catalog.pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey) and a.attname = 'owner_id'
     where k.contype = 'f'
  )
  select c.oid::regclass from pg_catalog.pg_class c
   where c.relnamespace in ('public'::regnamespace, 'fluid_private'::regnamespace)
     and c.relkind in ('r', 'p') and not c.relispartition
     and exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = c.oid and a.attname in ('owner_id', 'auth_user_id')
                    and a.atttypid = 'uuid'::regtype and not a.attisdropped)
     and c.oid not in (select rel from workspace_tables)
   order by c.oid::regclass::text;
$$;
revoke all on function fluid_private.person_owned_tables() from public, anon, authenticated, service_role;

-- Whether p_person's first workspace whose id is their own was handed to someone else: it then
-- stays when they delete their account.
create function fluid_private.first_workspace_handed_over(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspaces w where w.id = p_person)
     and not exists (select 1 from public.workspace_members m
                      where m.workspace_id = p_person and m.user_id = p_person and m.role = 'owner');
$$;
revoke all on function fluid_private.first_workspace_handed_over(uuid) from public, anon, authenticated, service_role;

-- Server only: the same, for the deletion steps (they then leave that workspace's runs, plan and
-- files alone).
create function public.account_first_workspace_kept(p_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select fluid_private.first_workspace_handed_over(p_owner);
$$;
revoke all on function public.account_first_workspace_kept(uuid) from public, anon, authenticated;
grant execute on function public.account_first_workspace_kept(uuid) to service_role;

-- Deletes p_person's rows in the person tables only (fluid_private.person_owned_tables), with the
-- rows of tables without an owner column that point at them, in passes like
-- fluid_private.purge_owned_rows. No accounting copy: the workspaces' credits and runs stay with
-- them. The caller holds the receipt and the locks, and ends with fluid_private.finish_purge().
create function fluid_private.purge_person_rows(p_person uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record; n bigint; m bigint; total bigint := 0; pass integer := 0; blocked text; progressed boolean;
  rows_sql text; tables jsonb := '{}'::jsonb;
begin
  perform pg_catalog.set_config('embel.account_purge', p_person::text, true);
  insert into fluid_private.account_purge_transactions (xact, subject_id) values (pg_catalog.pg_current_xact_id(), p_person)
    on conflict (xact) do nothing;
  set constraints all deferred;
  loop
    pass := pass + 1; blocked := null; progressed := false;
    for t in
      select c.oid::regclass as rel,
             pg_catalog.string_agg(pg_catalog.format('%I = $1', a.attname), ' or ' order by a.attname) as owner_filter
        from pg_catalog.pg_class c
        join pg_catalog.pg_attribute a on a.attrelid = c.oid
       where c.oid in (select x from fluid_private.person_owned_tables() x)
         and a.attname in ('owner_id', 'auth_user_id') and a.atttypid = 'uuid'::regtype and not a.attisdropped
       group by c.oid
       order by c.oid::regclass::text
    loop
      rows_sql := pg_catalog.format('select * from %s where %s', t.rel, t.owner_filter);
      begin
        n := fluid_private.account_purge_dependents(t.rel, rows_sql, p_person, 1);
        execute pg_catalog.format('delete from %s where %s', t.rel, t.owner_filter) using p_person;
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
revoke all on function fluid_private.purge_person_rows(uuid) from public, anon, authenticated, service_role;

-- The account purge of 20261202130000_workspace_invitations.sql (part 3's shared purge loop and
-- part 5's two invitation statements, kept) with two changes, marked below:
-- refused while the person owns a workspace someone else belongs to, and a first workspace whose
-- id is the account's own that was handed to someone else is kept (only the person's own records
-- go). It answers firstWorkspaceKept.
create or replace function public.account_deletion_purge(p_owner uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r fluid_private.account_deletion_receipts; m bigint; total bigint; tables jsonb; result jsonb; kept boolean;
begin
  if p_owner is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into r from fluid_private.account_deletion_receipts
   where pending_owner_id = p_owner and subject_kind = 'account' for update;
  if not found then raise exception 'deletion_not_started' using errcode = 'P0002'; end if;
  if exists (select 1 from public.workspace_members x where x.user_id = p_owner and x.role = 'owner' and x.workspace_id <> p_owner) then
    raise exception 'workspaces_remaining' using errcode = '55000';
  end if;
  -- Part 6: never while someone else belongs to a workspace the person owns.
  if exists (select 1 from public.account_deletion_blockers(p_owner)) then
    raise exception 'workspace_has_members' using errcode = '55000';
  end if;
  -- The same locks start_generation takes, in the same order (the person's, then their first
  -- workspace's): no run can be admitted mid-purge, in any workspace.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation_person:' || p_owner::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_owner::text, 0));

  -- Part 6: a first workspace with the account's id that now belongs to someone else stays.
  kept := fluid_private.first_workspace_handed_over(p_owner);
  if kept then
    result := fluid_private.purge_person_rows(p_owner);
  else
    result := fluid_private.purge_owned_rows(p_owner, r.id, false);
  end if;
  total := (result ->> 'deletedRows')::bigint;
  tables := result -> 'tables';

  -- The person's memberships, then their first workspace when its id is the account's and nobody
  -- else is in it (its data went above), then their name as the creator of any other workspace.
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
  -- Added for invitations (part 5): the person as the sender or acceptor of an invitation.
  update public.workspace_invitations set invited_by = null where invited_by = p_owner;
  update public.workspace_invitations set accepted_by = null where accepted_by = p_owner;
  perform fluid_private.finish_purge();

  update fluid_private.account_deletion_receipts
     set state = case when state = 'completed' then state else 'data_deleted' end,
         data_deleted_at = coalesce(data_deleted_at, clock_timestamp()), deleted_rows = deleted_rows + total
   where id = r.id returning * into r;
  return jsonb_build_object('receiptId', r.id, 'deletedRows', total, 'tables', tables, 'firstWorkspaceKept', kept);
end $$;
revoke all on function public.account_deletion_purge(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_purge(uuid) to service_role;


-- 4. "Download my data" ---------------------------------------------------------------------

-- The tables of public.account_export_tables that are about a person (read for the signed-in
-- person); the others hold a workspace's data (read for the workspaces they own).
create function public.account_export_person_tables() returns setof text
language sql stable security definer set search_path = '' as $$
  select c.relname::text from pg_catalog.pg_class c
   where c.oid in (select x from fluid_private.person_owned_tables() x)
     and c.relnamespace = 'public'::regnamespace
   order by 1;
$$;
revoke all on function public.account_export_person_tables() from public, anon, service_role;
grant execute on function public.account_export_person_tables() to authenticated;

commit;
