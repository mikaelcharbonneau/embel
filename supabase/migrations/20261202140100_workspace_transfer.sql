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
--
-- Rollback: drop the three functions.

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
  if not exists (select 1 from public.workspace_members x
                  where x.workspace_id = p_workspace_id and x.user_id = me and x.role = 'owner') then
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
  select * into w from public.workspaces where id = p_workspace_id for update;
  if not found or not exists (select 1 from public.workspace_members x
                               where x.workspace_id = p_workspace_id and x.user_id = me and x.role = 'owner') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_new_owner = me or not exists (select 1 from public.workspace_members x
                                      where x.workspace_id = p_workspace_id and x.user_id = p_new_owner and x.role = 'member') then
    raise exception 'transfer_member_required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_workspaces:' || p_new_owner::text, 0));
  select count(*) into owned from public.workspace_members x
   where x.user_id = p_new_owner and x.role = 'owner';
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

-- Server only: the workspaces p_owner owns that someone else belongs to.
create function public.account_deletion_blockers(p_owner uuid)
returns table (workspace_id uuid, name text, member_count integer)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, (select count(*)::integer from public.workspace_members x where x.workspace_id = w.id)
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
   where m.user_id = p_owner and m.role = 'owner'
     and exists (select 1 from public.workspace_members x where x.workspace_id = w.id and x.user_id <> p_owner)
   order by w.created_at, w.id;
$$;
revoke all on function public.account_deletion_blockers(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_blockers(uuid) to service_role;

commit;
