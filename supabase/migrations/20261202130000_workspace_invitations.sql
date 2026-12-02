-- Workspaces, part 5: members and invitations (docs/workspaces.md, docs/workspace-invitations.md).
--
-- People join a workspace by an email invitation (the owner types an address, Embel emails a
-- link, the person signs in or creates an account with that address, then accepts) or through
-- the workspace's invite link (anyone who has it can join until it expires; the owner can turn it
-- off or replace it). The owner decided on December 1, 2026: a plan's member limit counts the
-- owner (Free 1, Pro 3, Studio 10) and the pending email invitations; after a downgrade nobody is
-- removed, but the workspace can't invite until it fits; members see each other's names and
-- emails.
--
--   1. public.workspace_invitations: one row per invitation. Only the SHA-256 of its token is
--      kept; the token itself exists only in the email or the link. At most one live link and one
--      live invitation per address per workspace. RLS forced and no grants: only the functions
--      below read or write it.
--   2. The member limit of the workspace's plan (credit_accounts.plan_id, Free when absent) and
--      the places taken: members plus pending email invitations that have not expired.
--   3. Owner: invite by email (at most 20 a day per workspace; inviting an address again replaces
--      its live invitation), make or replace the invite link (at most 20 a day), list and revoke
--      invitations, remove a member (one removed from their only workspace gets a new one). Any
--      member: list the members, leave (not the owner, nor from their only workspace). Any
--      signed-in person: accept. Server only (service_role): the preview the accept page shows
--      before sign-in.
--   4. Every change to a workspace's members and invitations takes the transaction lock
--      embel_workspace_members:<workspace>, so two people accepting the last place at the same
--      time cannot both join, and the limit holds between an invitation and an acceptance.
--   5. The account purge clears the person as the sender or acceptor of invitations: like
--      workspaces.created_by, these refer to auth.users without cascade.
--
-- Rollback: restore public.account_deletion_purge from 20261202110000_workspaces_switcher.sql,
-- then drop the functions below and public.workspace_invitations. Members who joined stay members
-- (ordinary workspace_members rows).

begin;

-- 1. Invitations ---------------------------------------------------------------------------

create table public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null constraint workspace_invitations_kind_check check (kind in ('email', 'link')),
  -- Email invitations only, lower-cased.
  email text constraint workspace_invitations_email_check
    check (char_length(email) between 3 and 254 and email = pg_catalog.lower(email)
           and email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'),
  -- SHA-256 (hex) of the token. The token is never stored.
  token_hash text not null constraint workspace_invitations_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Who sent it; cleared by the account purge. No cascade: see step 5.
  invited_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  -- Email invitations are used once. A link is used any number of times until it expires and
  -- records no acceptance.
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id),
  revoked_at timestamptz,
  constraint workspace_invitations_token_hash_key unique (token_hash),
  constraint workspace_invitations_email_kind check ((kind = 'email') = (email is not null)),
  constraint workspace_invitations_link_not_accepted check (kind = 'email' or (accepted_at is null and accepted_by is null)),
  constraint workspace_invitations_expiry check (expires_at > created_at)
);
create unique index workspace_invitations_one_link on public.workspace_invitations (workspace_id)
  where kind = 'link' and revoked_at is null;
create unique index workspace_invitations_one_per_address on public.workspace_invitations (workspace_id, email)
  where kind = 'email' and revoked_at is null and accepted_at is null;
create index workspace_invitations_recent on public.workspace_invitations (workspace_id, kind, created_at);
create index workspace_invitations_invited_by on public.workspace_invitations (invited_by) where invited_by is not null;
create index workspace_invitations_accepted_by on public.workspace_invitations (accepted_by) where accepted_by is not null;
alter table public.workspace_invitations enable row level security;
alter table public.workspace_invitations force row level security;
revoke all on table public.workspace_invitations from public, anon, authenticated, service_role;

-- 2. Places ---------------------------------------------------------------------------------

-- The workspace's plan: its credit account's, Free when it has none yet.
create function fluid_private.workspace_plan(p_workspace uuid) returns fluid_private.plans
language sql stable security definer set search_path = '' as $$
  select p.* from fluid_private.plans p
   where p.id = coalesce((select a.plan_id from public.credit_accounts a where a.owner_id = p_workspace), 'free')
$$;
revoke all on function fluid_private.workspace_plan(uuid) from public, anon, authenticated, service_role;

create function fluid_private.workspace_member_limit(p_workspace uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((fluid_private.workspace_plan(p_workspace)).max_members, 1)
$$;
revoke all on function fluid_private.workspace_member_limit(uuid) from public, anon, authenticated, service_role;

-- Members plus pending email invitations (not accepted, revoked or expired), leaving out one
-- invitation when asked (the one being accepted, which already holds its place).
create function fluid_private.workspace_places_taken(p_workspace uuid, p_except uuid default null) returns integer
language sql stable security definer set search_path = '' as $$
  select ((select count(*) from public.workspace_members m where m.workspace_id = p_workspace)
        + (select count(*) from public.workspace_invitations i
            where i.workspace_id = p_workspace and i.kind = 'email' and i.accepted_at is null
              and i.revoked_at is null and i.expires_at > now() and i.id is distinct from p_except))::integer
$$;
revoke all on function fluid_private.workspace_places_taken(uuid, uuid) from public, anon, authenticated, service_role;

-- Whether a person belongs to a workspace other than this one (that is not being deleted).
create function fluid_private.has_other_workspace(p_user uuid, p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
     where m.user_id = p_user and m.workspace_id <> p_workspace and w.deletion_requested_at is null)
$$;
revoke all on function fluid_private.has_other_workspace(uuid, uuid) from public, anon, authenticated, service_role;

-- Serializes every change to a workspace's members and invitations until the transaction ends.
create function fluid_private.lock_workspace_members(p_workspace uuid) returns void
language sql security definer set search_path = '' as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_workspace_members:' || p_workspace::text, 0))
$$;
revoke all on function fluid_private.lock_workspace_members(uuid) from public, anon, authenticated, service_role;

-- 3. Functions --------------------------------------------------------------------------------

-- Any member: the workspace, its plan, the places taken and the members with their names and
-- emails. The answer is the same for the owner and for a member.
create function public.list_workspace_members(p_workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w public.workspaces; plan fluid_private.plans;
begin
  perform fluid_private.my_workspace_role(p_workspace_id);
  select * into strict w from public.workspaces where id = p_workspace_id;
  plan := fluid_private.workspace_plan(p_workspace_id);
  return jsonb_build_object(
    'workspace', jsonb_build_object('id', w.id, 'name', w.name),
    'plan', jsonb_build_object('id', plan.id, 'name', plan.name),
    'seats', jsonb_build_object(
      'members', (select count(*) from public.workspace_members m where m.workspace_id = w.id),
      'pending', (select count(*) from public.workspace_invitations i
                   where i.workspace_id = w.id and i.kind = 'email' and i.accepted_at is null
                     and i.revoked_at is null and i.expires_at > now()),
      'limit', coalesce(plan.max_members, 1)),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'userId', m.user_id,
               'name', nullif(pg_catalog.btrim(p.full_name), ''),
               'email', u.email,
               'role', m.role,
               'joinedAt', m.created_at)
             order by (m.role = 'owner') desc, m.created_at, m.user_id)
        from public.workspace_members m
        left join auth.users u on u.id = m.user_id
        left join public.account_profiles p on p.owner_id = m.user_id
       where m.workspace_id = w.id), '[]'::jsonb));
end $$;
revoke all on function public.list_workspace_members(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_workspace_members(uuid) to authenticated;

-- Owner: the pending (and expired, not yet cancelled) email invitations and the invite link.
-- Never a token.
create function public.list_workspace_invitations(p_workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fluid_private.my_workspace_role(p_workspace_id, true);
  return jsonb_build_object(
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'email', i.email, 'createdAt', i.created_at, 'expiresAt', i.expires_at,
               'expired', i.expires_at <= now())
             order by i.created_at, i.id)
        from public.workspace_invitations i
       where i.workspace_id = p_workspace_id and i.kind = 'email' and i.accepted_at is null and i.revoked_at is null),
      '[]'::jsonb),
    'link', (
      select jsonb_build_object('id', i.id, 'createdAt', i.created_at, 'expiresAt', i.expires_at,
                                'expired', i.expires_at <= now())
        from public.workspace_invitations i
       where i.workspace_id = p_workspace_id and i.kind = 'link' and i.revoked_at is null));
end $$;
revoke all on function public.list_workspace_invitations(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_workspace_invitations(uuid) to authenticated;

-- Owner: invites an address. Answers the same whether or not the address has an account (it is
-- never looked up, except among this workspace's members). The server emails the link.
create function public.invite_workspace_member(p_workspace_id uuid, p_email text, p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); e text := pg_catalog.lower(pg_catalog.btrim(p_email)); inv public.workspace_invitations;
  w public.workspaces;
begin
  perform fluid_private.my_workspace_role(p_workspace_id, true);
  if e is null or char_length(e) not between 3 and 254
     or e !~ '^[^@[:space:][:cntrl:]<>(),;:"\\]+@[^@[:space:][:cntrl:]<>(),;:"\\]+\.[^@[:space:][:cntrl:]<>(),;:"\\]+$'
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform fluid_private.lock_workspace_members(p_workspace_id);
  if exists (select 1 from public.workspace_members m join auth.users u on u.id = m.user_id
              where m.workspace_id = p_workspace_id and pg_catalog.lower(u.email) = e) then
    raise exception 'already_member' using errcode = 'PT409';
  end if;
  if (select count(*) from public.workspace_invitations i
       where i.workspace_id = p_workspace_id and i.kind = 'email' and i.created_at > now() - interval '1 day') >= 20 then
    raise exception 'invitation_limit' using errcode = 'PT429';
  end if;
  -- Inviting the address again replaces its live invitation, whose place is then free.
  update public.workspace_invitations i set revoked_at = now()
   where i.workspace_id = p_workspace_id and i.kind = 'email' and i.email = e
     and i.revoked_at is null and i.accepted_at is null;
  if fluid_private.workspace_places_taken(p_workspace_id) >= fluid_private.workspace_member_limit(p_workspace_id) then
    raise exception 'workspace_full' using errcode = 'PT409';
  end if;
  insert into public.workspace_invitations (workspace_id, kind, email, token_hash, invited_by)
    values (p_workspace_id, 'email', e, p_token_hash, me) returning * into inv;
  select * into strict w from public.workspaces where id = p_workspace_id;
  return jsonb_build_object(
    'invitation_id', inv.id, 'email', inv.email, 'created_at', inv.created_at, 'expires_at', inv.expires_at,
    'workspace_name', w.name,
    'inviter_name', (select nullif(pg_catalog.btrim(p.full_name), '') from public.account_profiles p where p.owner_id = me));
end $$;
revoke all on function public.invite_workspace_member(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.invite_workspace_member(uuid, text, text) to authenticated;

-- Owner: makes the workspace's invite link, replacing (and so turning off) the one before.
create function public.create_workspace_invite_link(p_workspace_id uuid, p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare inv public.workspace_invitations;
begin
  perform fluid_private.my_workspace_role(p_workspace_id, true);
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform fluid_private.lock_workspace_members(p_workspace_id);
  if (select count(*) from public.workspace_invitations i
       where i.workspace_id = p_workspace_id and i.kind = 'link' and i.created_at > now() - interval '1 day') >= 20 then
    raise exception 'invitation_limit' using errcode = 'PT429';
  end if;
  update public.workspace_invitations i set revoked_at = now()
   where i.workspace_id = p_workspace_id and i.kind = 'link' and i.revoked_at is null;
  if fluid_private.workspace_places_taken(p_workspace_id) >= fluid_private.workspace_member_limit(p_workspace_id) then
    raise exception 'workspace_full' using errcode = 'PT409';
  end if;
  insert into public.workspace_invitations (workspace_id, kind, token_hash, invited_by)
    values (p_workspace_id, 'link', p_token_hash, auth.uid()) returning * into inv;
  return jsonb_build_object('invitation_id', inv.id, 'created_at', inv.created_at, 'expires_at', inv.expires_at);
end $$;
revoke all on function public.create_workspace_invite_link(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.create_workspace_invite_link(uuid, text) to authenticated;

-- Owner: cancels an email invitation or the link. Cancelling twice is harmless.
create function public.revoke_workspace_invitation(p_workspace_id uuid, p_invitation_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inv public.workspace_invitations;
begin
  perform fluid_private.my_workspace_role(p_workspace_id, true);
  perform fluid_private.lock_workspace_members(p_workspace_id);
  select * into inv from public.workspace_invitations i
   where i.id = p_invitation_id and i.workspace_id = p_workspace_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if inv.accepted_at is not null then raise exception 'invitation_used' using errcode = 'PT409'; end if;
  update public.workspace_invitations set revoked_at = coalesce(revoked_at, now()) where id = inv.id;
  return inv.id;
end $$;
revoke all on function public.revoke_workspace_invitation(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.revoke_workspace_invitation(uuid, uuid) to authenticated;

-- Owner: removes a member. The owner can't be removed (transfer the workspace first). What the
-- member made stays in the workspace. Everyone keeps at least one workspace: a person removed
-- from their only one gets a new, empty workspace of their own (part 3's first-workspace rule;
-- the Free plan's monthly credits only if they never had them).
create function public.remove_workspace_member(p_workspace_id uuid, p_user_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  perform fluid_private.my_workspace_role(p_workspace_id, true);
  perform fluid_private.lock_workspace_members(p_workspace_id);
  select m.role into r from public.workspace_members m where m.workspace_id = p_workspace_id and m.user_id = p_user_id;
  if r is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if r = 'owner' then raise exception 'owner_cannot_leave' using errcode = 'PT409'; end if;
  delete from public.workspace_members where workspace_id = p_workspace_id and user_id = p_user_id;
  if not fluid_private.has_other_workspace(p_user_id, p_workspace_id) then
    perform fluid_private.create_first_workspace(p_user_id, 'My workspace');
  end if;
  return p_user_id;
end $$;
revoke all on function public.remove_workspace_member(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.remove_workspace_member(uuid, uuid) to authenticated;

-- A member leaves. The owner can't (transfer the workspace first), and nobody can leave their
-- only workspace: a person always belongs to at least one.
create function public.leave_workspace(p_workspace_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if fluid_private.my_workspace_role(p_workspace_id) = 'owner' then
    raise exception 'owner_cannot_leave' using errcode = 'PT409';
  end if;
  perform fluid_private.lock_workspace_members(p_workspace_id);
  if not fluid_private.has_other_workspace(me, p_workspace_id) then
    raise exception 'last_workspace' using errcode = 'PT409';
  end if;
  delete from public.workspace_members where workspace_id = p_workspace_id and user_id = me and role = 'member';
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  return me;
end $$;
revoke all on function public.leave_workspace(uuid) from public, anon, authenticated, service_role;
grant execute on function public.leave_workspace(uuid) to authenticated;

-- Any signed-in person with a confirmed email: joins through an invitation. Under the
-- workspace's member lock it refuses a revoked, used (email) or expired invitation, an email
-- invitation for another address, and a workspace with no free place; then adds the member and
-- remembers the workspace as the person's current one.
create function public.accept_workspace_invitation(p_token_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); inv public.workspace_invitations; w public.workspaces; my_email text;
  confirmed timestamptz; was_member boolean;
begin
  if me is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into inv from public.workspace_invitations i where i.token_hash = p_token_hash;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform fluid_private.lock_workspace_members(inv.workspace_id);
  -- Read again under the lock: an acceptance or a revocation may have finished meanwhile.
  select * into inv from public.workspace_invitations i where i.id = inv.id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into strict w from public.workspaces where id = inv.workspace_id;
  if inv.revoked_at is not null or w.deletion_requested_at is not null then
    raise exception 'invitation_revoked' using errcode = 'PT410';
  end if;
  if inv.kind = 'email' and inv.accepted_at is not null then
    if inv.accepted_by = me then
      return jsonb_build_object('workspace_id', w.id, 'workspace_name', w.name, 'already_member', true);
    end if;
    raise exception 'invitation_used' using errcode = 'PT409';
  end if;
  if inv.expires_at <= now() then raise exception 'invitation_expired' using errcode = 'PT410'; end if;
  select pg_catalog.lower(u.email), u.email_confirmed_at into my_email, confirmed from auth.users u where u.id = me;
  if inv.kind = 'email' and my_email is distinct from inv.email then
    raise exception 'invitation_wrong_email' using errcode = 'PT403';
  end if;
  if confirmed is null then raise exception 'email_unconfirmed' using errcode = 'PT403'; end if;
  was_member := exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = me);
  if not was_member then
    if fluid_private.workspace_places_taken(w.id, case when inv.kind = 'email' then inv.id end)
       >= fluid_private.workspace_member_limit(w.id) then
      raise exception 'workspace_full' using errcode = 'PT409';
    end if;
    insert into public.workspace_members (workspace_id, user_id, role) values (w.id, me, 'member');
  end if;
  -- An email invitation is used once. Joining in any way also uses up the person's own pending
  -- email invitation to this workspace, so it stops holding a place.
  update public.workspace_invitations i set accepted_at = now(), accepted_by = me
   where i.workspace_id = w.id and i.kind = 'email' and i.email = my_email
     and i.accepted_at is null and i.revoked_at is null;
  perform fluid_private.remember_workspace(me, w.id);
  return jsonb_build_object('workspace_id', w.id, 'workspace_name', w.name, 'already_member', was_member);
end $$;
revoke all on function public.accept_workspace_invitation(text) from public, anon, authenticated, service_role;
grant execute on function public.accept_workspace_invitation(text) to authenticated;

-- Server only (service_role): what the accept page shows before anyone signs in. The address of
-- an email invitation is returned to the server, which masks it.
create function public.workspace_invitation_preview(p_token_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare inv public.workspace_invitations; w public.workspaces; inviter text; state text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into inv from public.workspace_invitations i where i.token_hash = p_token_hash;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into strict w from public.workspaces where id = inv.workspace_id;
  select nullif(pg_catalog.btrim(p.full_name), '') into inviter from public.account_profiles p where p.owner_id = inv.invited_by;
  state := case
    when inv.revoked_at is not null or w.deletion_requested_at is not null then 'revoked'
    when inv.kind = 'email' and inv.accepted_at is not null then 'used'
    when inv.expires_at <= now() then 'expired'
    when fluid_private.workspace_places_taken(w.id, case when inv.kind = 'email' then inv.id end)
         >= fluid_private.workspace_member_limit(w.id) then 'full'
    else 'open' end;
  return jsonb_build_object('kind', inv.kind, 'state', state, 'workspace_name', w.name, 'inviter_name', inviter,
                            'email', inv.email, 'expires_at', inv.expires_at);
end $$;
revoke all on function public.workspace_invitation_preview(text) from public, anon, authenticated;
grant execute on function public.workspace_invitation_preview(text) to service_role;

-- 5. The account purge clears the person from invitations ---------------------------------------
-- The purge of 20261202110000_workspaces_switcher.sql with two added statements, marked below.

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
  -- Added for invitations (part 5): the person as the sender or acceptor of an invitation.
  update public.workspace_invitations set invited_by = null where invited_by = p_owner;
  update public.workspace_invitations set accepted_by = null where accepted_by = p_owner;
  perform fluid_private.finish_purge();

  update fluid_private.account_deletion_receipts
     set state = case when state = 'completed' then state else 'data_deleted' end,
         data_deleted_at = coalesce(data_deleted_at, clock_timestamp()), deleted_rows = deleted_rows + total
   where id = r.id returning * into r;
  return jsonb_build_object('receiptId', r.id, 'deletedRows', total, 'tables', tables);
end $$;
revoke all on function public.account_deletion_purge(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_purge(uuid) to service_role;

commit;
