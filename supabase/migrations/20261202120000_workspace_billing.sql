-- Workspaces, part 4: billing per workspace (docs/workspaces.md, docs/payments.md).
--
-- Since part 1 every credit and billing row's owner_id is a workspace (a person's first
-- workspace has the account's id; later ones have random ids), and since part 2 reading a
-- workspace's credits is a matter of membership. The owner decided on December 1, 2026 that
-- the workspace pays: its own plan and credits, managed by its owner only, spent by every
-- member. This migration:
--
--   1. Gives the Free plan's monthly credits only to a workspace with free_allowance (each
--      person's first workspace, once ever: fluid_private.free_allowance_claims). Any other
--      workspace on Free receives 0 credits a month. Nothing else about periods changes, and
--      credits still don't roll over: a workspace without the allowance that returns to Free
--      from a paid plan starts its Free period with 0 (ensure_credit_period, which
--      billing_apply_subscription calls when a plan ends). A workspace with the allowance is
--      treated exactly as every account was before.
--   2. billing_link_customer records a Stripe customer for a workspace. It checked
--      auth.users, which holds only first workspaces' ids; a workspace being deleted is
--      refused.
--   3. public.authorize_workspace_billing(p_workspace_id): Checkout and the customer portal
--      are the owner's. Anyone else, member or not, gets the usual "not found"
--      (require_member(..., true)); the server, which has already checked that the person
--      belongs to the workspace, answers a member 403 workspace_owner_required. Returns the
--      owner's email, which the server gives Stripe for receipts.
--   4. public.get_billing_summary(p_workspace_id), part 2's overload, also answers which
--      workspace it is, its member count and its plan's member limit, whether it receives
--      the Free allowance and the credits it receives each period; each plan in the list
--      says how many people it allows. Every member reads the same answer (the reader's role
--      is in the browser's session). The overload without arguments (the previous app
--      release) is unchanged.
--   5. public.billing_owned_customers(p_person), server only: the Stripe customers of the
--      workspaces a person owns, with their member counts, so account deletion can cancel the
--      plans that go with the account (src/server/billing/account-deletion.ts).
--
-- No data changes. Production has no billing rows yet, and every existing workspace is a
-- first workspace with the allowance, so no balance changes either.
--
-- Rollback (deploy the previous app release first): re-run ensure_credit_period from
-- 20261111100000_stripe_billing.sql, billing_link_customer from the same file (with its
-- revoke and grant), get_billing_summary(uuid) from
-- 20261202100100_workspace_access_functions.sql, then drop
-- public.authorize_workspace_billing(uuid), public.billing_owned_customers(uuid),
-- fluid_private.workspace_free_allowance(uuid) and
-- fluid_private.workspace_monthly_credits(uuid, text).

begin;

-- 1. The Free allowance goes to the first workspace only ------------------------------------

-- Whether a workspace receives the Free plan's monthly credits. Unknown ids do not.
create function fluid_private.workspace_free_allowance(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select w.free_allowance from public.workspaces w where w.id = p_workspace), false);
$$;
revoke all on function fluid_private.workspace_free_allowance(uuid) from public, anon, authenticated, service_role;

-- The credits a workspace receives at the start of a period on a plan: the plan's monthly
-- credits, or 0 on Free for a workspace without the Free allowance. Null for an unknown plan.
create function fluid_private.workspace_monthly_credits(p_workspace uuid, p_plan text) returns integer
language sql stable security definer set search_path = '' as $$
  select case when p.id = 'free' and not fluid_private.workspace_free_allowance(p_workspace) then 0
              else p.monthly_credits end
    from fluid_private.plans p where p.id = p_plan;
$$;
revoke all on function fluid_private.workspace_monthly_credits(uuid, text) from public, anon, authenticated, service_role;

-- The body of 20261111100000_stripe_billing.sql with one change, marked below: the allowance
-- of a Free period is 0 for a workspace without the Free allowance.
create or replace function fluid_private.ensure_credit_period(p_owner uuid) returns public.credit_accounts
language plpgsql security definer set search_path = '' as $$
declare a public.credit_accounts; monthly integer; balance integer;
begin
  insert into public.credit_accounts (owner_id, period_start, period_end)
    values (p_owner, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month')
    on conflict (owner_id) do nothing;
  select * into strict a from public.credit_accounts where owner_id = p_owner for update;
  if a.plan_id <> 'free' and (a.period_end <= now() or not fluid_private.billing_has_live_subscription(p_owner)) then
    if a.period_end <= now() and fluid_private.billing_has_live_subscription(p_owner) then
      -- Waiting for the renewal invoice to be paid; nothing is granted before it is.
      return a;
    end if;
    update public.credit_accounts
       set plan_id = 'free', period_start = date_trunc('month', now()), period_end = date_trunc('month', now()) + interval '1 month',
           granted_period_start = null, granted_allowance = null, updated_at = now()
     where owner_id = p_owner returning * into a;
  elsif a.period_end <= now() then
    update public.credit_accounts
       set period_start = date_trunc('month', now()), period_end = date_trunc('month', now()) + interval '1 month', updated_at = now()
     where owner_id = p_owner returning * into a;
  end if;
  if a.granted_period_start is distinct from a.period_start then
    select monthly_credits into strict monthly from fluid_private.plans where id = a.plan_id;
    -- Changed: the Free plan's credits go only to a workspace with the Free allowance.
    if a.plan_id = 'free' and not fluid_private.workspace_free_allowance(p_owner) then
      monthly := 0;
    end if;
    balance := fluid_private.credit_balance(p_owner);
    if monthly - balance <> 0 then
      insert into public.credit_entries (owner_id, delta, kind, note) values (p_owner, monthly - balance, 'grant', 'Monthly allowance');
    end if;
    update public.credit_accounts set granted_period_start = a.period_start, granted_allowance = monthly, updated_at = now()
     where owner_id = p_owner returning * into a;
  end if;
  return a;
end $$;
revoke all on function fluid_private.ensure_credit_period(uuid) from public, anon, authenticated, service_role;

-- 2. A Stripe customer per workspace ----------------------------------------------------------

-- Records the Stripe customer the server created for a workspace. Returns the workspace's
-- customer, which is the existing one if it already had one.
create or replace function public.billing_link_customer(p_owner uuid, p_customer text) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if p_owner is null or p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]{1,250}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Changed: the owner is a workspace that is not being deleted (it was an account).
  if not exists (select 1 from public.workspaces w where w.id = p_owner and w.deletion_requested_at is null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  insert into fluid_private.billing_customers (owner_id, stripe_customer_id) values (p_owner, p_customer)
    on conflict (owner_id) do nothing;
  select stripe_customer_id into strict c from fluid_private.billing_customers where owner_id = p_owner;
  return c;
end $$;
revoke all on function public.billing_link_customer(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_link_customer(uuid, text) to service_role;

-- 3. Only the owner manages billing ------------------------------------------------------------

-- Checkout and the customer portal, with the signed-in person's own login. Anyone but the
-- owner (a member, a stranger), or a workspace being deleted: the "not found" of a workspace
-- that isn't theirs, the same for all of them. The owner: the workspace and their email
-- (Stripe sends receipts there).
create function public.authorize_workspace_billing(p_workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w uuid := fluid_private.require_member(p_workspace_id, true);
begin
  if exists (select 1 from public.workspaces x where x.id = w and x.deletion_requested_at is not null) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  -- The owner's email: the workspace's owner is the caller, checked just above.
  return jsonb_build_object('workspaceId', w, 'email',
    (select u.email from public.workspace_members m join auth.users u on u.id = m.user_id
      where m.workspace_id = w and m.role = 'owner'));
end $$;
revoke all on function public.authorize_workspace_billing(uuid) from public, anon, service_role;
grant execute on function public.authorize_workspace_billing(uuid) to authenticated;

-- 4. The billing summary of a workspace ---------------------------------------------------------

-- Part 2's overload (20261202100100_workspace_access_functions.sql) with the workspace's own
-- facts added under "workspace" and each plan's member limit. Any member may read it, and every
-- member reads the same answer.
-- "maxMembers" is the limit of the plan in effect (credit_accounts.plan_id, the plan whose
-- credits were granted); "monthlyCredits" what the workspace receives each period on it.
create or replace function public.get_billing_summary(p_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o uuid := fluid_private.require_member(p_workspace_id); a public.credit_accounts;
  s fluid_private.billing_subscriptions; w public.workspaces;
begin
  a := fluid_private.ensure_credit_period(o);
  select * into strict w from public.workspaces where id = o;
  select bs.* into s from fluid_private.billing_subscriptions bs where bs.owner_id = o
   order by fluid_private.billing_subscription_live(bs) desc, bs.current_period_end desc limit 1;
  return jsonb_build_object(
    'planId', a.plan_id,
    'balance', fluid_private.credit_balance(o),
    'periodEnd', a.period_end,
    'subscription', case when s.stripe_subscription_id is null or not fluid_private.billing_subscription_live(s) then null
      else jsonb_build_object('planId', s.plan_id, 'status', s.status, 'cancelAtPeriodEnd', s.cancel_at_period_end,
                              'currentPeriodEnd', s.current_period_end)
           || case when s.pending_plan_id is null then '{}'::jsonb
                   else jsonb_build_object('pendingPlanId', s.pending_plan_id) end end,
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'monthlyCredits', p.monthly_credits,
                                                           'maxMembers', p.max_members)
                                        order by p.monthly_credits)
                         from fluid_private.plans p where p.active), '[]'::jsonb),
    'workspace', jsonb_build_object(
      'id', w.id,
      'name', w.name,
      'memberCount', (select count(*)::integer from public.workspace_members m where m.workspace_id = o),
      'maxMembers', (select p.max_members from fluid_private.plans p where p.id = a.plan_id),
      'freeAllowance', w.free_allowance,
      'monthlyCredits', fluid_private.workspace_monthly_credits(o, a.plan_id)));
end $$;
revoke all on function public.get_billing_summary(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_billing_summary(uuid) to authenticated;

-- 5. Account deletion: the plans of the workspaces a person owns ------------------------------

-- Server only. The Stripe customers of the workspaces the person owns, with each workspace's
-- member count (a workspace shared with others keeps its plan; deleting the account is
-- refused while the person owns one).
create function public.billing_owned_customers(p_person uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'workspaceId', c.owner_id, 'customerId', c.stripe_customer_id,
           'memberCount', (select count(*)::integer from public.workspace_members x where x.workspace_id = c.owner_id))
           order by c.owner_id), '[]'::jsonb)
    from public.workspace_members m
    join fluid_private.billing_customers c on c.owner_id = m.workspace_id
   where m.user_id = p_person and m.role = 'owner';
$$;
revoke all on function public.billing_owned_customers(uuid) from public, anon, authenticated;
grant execute on function public.billing_owned_customers(uuid) to service_role;

commit;
