-- Paid plans bought in the iPhone and iPad app with Apple's In-App Purchase (docs/apple-billing.md).
--
-- The owner decided on December 8, 2026 that the app sells Pro and Studio through Apple's
-- In-App Purchase, at the website's prices, while the website keeps Stripe. A plan still
-- belongs to a workspace, whoever pays for it, and its credits follow the same rules as a
-- Stripe plan (docs/payments.md, "Credit rules"):
--   * Each Apple transaction (a purchase, a renewal, an upgrade) is applied once
--     (apple_transaction_grants, keyed by Apple's transaction id). One for a new period sets
--     the balance to the plan's allowance; one inside the period already granted adds only
--     the difference; one for an earlier period changes nothing.
--   * Apple starts a new billing period on an upgrade (Pro -> Studio) and refunds the unused
--     Pro time itself, so an upgrade is a new period with Studio's full allowance. A switch to
--     the smaller plan starts at the renewal (Apple's own rule): until then nothing changes
--     and pending_plan_id says what comes next.
--   * A subscription that ends (expired, refunded or revoked) returns the workspace to Free
--     unless another live subscription remains (ensure_credit_period, through
--     billing_has_live_subscription, which now counts Apple subscriptions too).
--   * A workspace pays one way at a time: a new Apple subscription is refused for a workspace
--     with a live Stripe subscription (billing_active_stripe), and Checkout refuses a
--     workspace with a live Apple one (billing_owner_state's appleLive; the server answers
--     billing_active_apple).
--   * An Apple subscription belongs to the workspace that first recorded it (the purchase's
--     appAccountToken). A later transaction of the same subscription naming another workspace
--     is refused (apple_other_workspace): one Apple ID can hold one Embel plan at a time.
--
-- New, for the server only (service_role): billing_apply_apple_transaction,
-- billing_apple_owner, billing_apple_notification_seen, billing_record_apple_notification.
-- fluid_private.billing_grant_store_period holds the credit rules any app store shares
-- (Google Play will call it too).
-- Changed: billing_has_live_subscription (counts Apple), billing_owner_state (adds
-- appleLive), get_billing_summary(uuid) (an Apple subscription shows like a Stripe one, and
-- "store" says which pays). Every other function keeps its body.
--
-- No data changes. Compatible with the previous app release: the summary only gains keys
-- (the website's schema is updated in the same release; until then its strict check would
-- refuse a summary that carries "store", so deploy the app before applying this, or together).
--
-- Rollback (deploy the previous app release first): re-run billing_has_live_subscription from
-- 20261111100000_stripe_billing.sql, billing_owner_state from 20261123100000_billing_pending_plan.sql
-- and get_billing_summary(uuid) from 20261202120000_workspace_billing.sql, with their revokes
-- and grants; then drop the four new functions, fluid_private.apple_subscription_live,
-- fluid_private.billing_grant_store_period and the three apple_* tables.

begin;

-- 1. Records ---------------------------------------------------------------------------------

-- One row per Apple subscription (Apple's original transaction id), as last read from a signed
-- transaction or notification. apple_signed_at orders them: an older signed record never
-- overwrites a newer one.
create table fluid_private.apple_subscriptions (
  original_transaction_id text primary key check (original_transaction_id ~ '^[0-9]{1,40}$'),
  owner_id uuid not null references public.workspaces (id) on delete cascade,
  environment text not null check (environment in ('Production', 'Sandbox', 'Xcode', 'LocalTesting')),
  product_id text not null check (length(product_id) between 1 and 200),
  plan_id text not null references fluid_private.plans (id) check (plan_id <> 'free'),
  -- active: paid until current_period_end; grace: Apple's billing grace period (the plan stays);
  -- retry: Apple is retrying a failed renewal; expired, revoked: ended.
  status text not null check (status in ('active', 'grace', 'retry', 'expired', 'revoked')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  auto_renew boolean not null default true,
  pending_plan_id text references fluid_private.plans (id) check (pending_plan_id is null or pending_plan_id <> 'free'),
  apple_signed_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index apple_subscriptions_owner on fluid_private.apple_subscriptions (owner_id);

-- One row per Apple transaction that was considered for credits, granted or not.
create table fluid_private.apple_transaction_grants (
  transaction_id text primary key check (transaction_id ~ '^[0-9]{1,40}$'),
  owner_id uuid not null references public.workspaces (id) on delete cascade,
  original_transaction_id text not null,
  plan_id text not null references fluid_private.plans (id),
  period_end timestamptz not null,
  credits integer not null,
  created_at timestamptz not null default clock_timestamp()
);
create index apple_transaction_grants_owner on fluid_private.apple_transaction_grants (owner_id);

-- App Store Server Notifications already applied (their notificationUUID and type only).
create table fluid_private.apple_notifications (
  notification_uuid uuid primary key,
  notification_type text not null check (length(notification_type) between 1 and 100),
  created_at timestamptz not null default clock_timestamp()
);

alter table fluid_private.apple_subscriptions enable row level security;
alter table fluid_private.apple_transaction_grants enable row level security;
alter table fluid_private.apple_notifications enable row level security;
revoke all on fluid_private.apple_subscriptions, fluid_private.apple_transaction_grants,
  fluid_private.apple_notifications
  from public, anon, authenticated, service_role;

-- 2. Shared rules ------------------------------------------------------------------------------

-- An Apple subscription that still pays for its plan. Apple ends one with a notification
-- (EXPIRED, REFUND, REVOKE); if that were missed, a status stops counting some time after the
-- period it was read for: 3 days for active (a renewal not heard of), 16 days for grace
-- (Apple's longest grace period) and 60 days for retry (Apple's retry window).
create function fluid_private.apple_subscription_live(s fluid_private.apple_subscriptions) returns boolean
language sql stable set search_path = '' as $$
  select case s.status
           when 'active' then s.current_period_end > now() - interval '3 days'
           when 'grace' then s.current_period_end > now() - interval '16 days'
           when 'retry' then s.current_period_end > now() - interval '60 days'
           else false end;
$$;
revoke all on function fluid_private.apple_subscription_live(fluid_private.apple_subscriptions) from public, anon, authenticated, service_role;

-- Changed: an Apple subscription counts too.
create or replace function fluid_private.billing_has_live_subscription(p_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from fluid_private.billing_subscriptions s
                  where s.owner_id = p_owner and fluid_private.billing_subscription_live(s))
      or exists (select 1 from fluid_private.apple_subscriptions s
                  where s.owner_id = p_owner and fluid_private.apple_subscription_live(s));
$$;
revoke all on function fluid_private.billing_has_live_subscription(uuid) from public, anon, authenticated, service_role;

-- 3. Server functions --------------------------------------------------------------------------

-- The credits of one paid period bought in an app store, with the rules of
-- billing_apply_invoice (20261111100000_stripe_billing.sql): a new period sets the balance to
-- the plan's allowance, the period already granted adds only a missing difference, an earlier
-- period changes nothing. The caller holds the workspace's lock and records the store's own
-- id so a purchase is applied once. Shared by Apple and, later, Google Play.
create function fluid_private.billing_grant_store_period(
  p_owner uuid, p_plan text, p_period_start timestamptz, p_period_end timestamptz)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.credit_accounts; monthly integer; grant_credits integer := 0; outcome text;
begin
  select monthly_credits into strict monthly from fluid_private.plans where id = p_plan and id <> 'free';
  insert into public.credit_accounts (owner_id, period_start, period_end)
    values (p_owner, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month')
    on conflict (owner_id) do nothing;
  select * into strict a from public.credit_accounts where owner_id = p_owner for update;
  if a.plan_id <> 'free' and a.period_end > p_period_end then
    -- A purchase of an earlier period arriving late: the newer period already has its allowance.
    outcome := 'stale';
  elsif a.plan_id <> 'free' and a.period_end = p_period_end and a.granted_period_start = a.period_start then
    -- The same paid period again: only a missing difference.
    outcome := 'same_period';
    grant_credits := greatest(monthly - coalesce(a.granted_allowance, 0), 0);
    if grant_credits > 0 then
      insert into public.credit_entries (owner_id, delta, kind, note) values (p_owner, grant_credits, 'grant', 'Plan upgrade');
    end if;
    update public.credit_accounts
       set plan_id = p_plan, granted_allowance = greatest(coalesce(granted_allowance, 0), monthly), updated_at = now()
     where owner_id = p_owner;
  else
    -- A new paid period (a purchase, a renewal, or an upgrade, which Apple bills as a new period).
    outcome := 'new_period';
    grant_credits := monthly - fluid_private.credit_balance(p_owner);
    if grant_credits <> 0 then
      insert into public.credit_entries (owner_id, delta, kind, note) values (p_owner, grant_credits, 'grant', 'Monthly allowance');
    end if;
    update public.credit_accounts
       set plan_id = p_plan, period_start = p_period_start, period_end = p_period_end,
           granted_period_start = p_period_start, granted_allowance = monthly, updated_at = now()
     where owner_id = p_owner;
  end if;
  return jsonb_build_object('outcome', outcome, 'credits', grant_credits);
end $$;
revoke all on function fluid_private.billing_grant_store_period(uuid, text, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- Saves an Apple subscription as the server just verified it (a signed transaction from the
-- app, or a signed App Store Server Notification) and grants the credits of its transaction,
-- once. p_auto_renew and p_pending_plan are null when the record carries no renewal
-- information (a transaction sent by the app): the stored values stay.
create function public.billing_apply_apple_transaction(
  p_owner uuid, p_environment text, p_original text, p_transaction text, p_product text, p_plan text,
  p_period_start timestamptz, p_period_end timestamptz, p_status text, p_auto_renew boolean,
  p_pending_plan text, p_signed_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s fluid_private.apple_subscriptions; a public.credit_accounts; stored boolean := false;
  granted jsonb; grant_credits integer := 0; outcome text := 'not_granted';
begin
  if p_owner is null or p_environment is null or p_original is null or p_original !~ '^[0-9]{1,40}$'
     or p_transaction is null or p_transaction !~ '^[0-9]{1,40}$' or p_product is null or p_plan is null
     or p_period_start is null or p_period_end is null or p_period_end <= p_period_start
     or p_status is null or p_status not in ('active', 'grace', 'retry', 'expired', 'revoked') or p_signed_at is null
     or p_environment not in ('Production', 'Sandbox', 'Xcode', 'LocalTesting')
     or length(p_product) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_plan = 'free' or not exists (select 1 from fluid_private.plans where id = p_plan) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_pending_plan is not null
     and (p_pending_plan = 'free' or not exists (select 1 from fluid_private.plans where id = p_pending_plan)) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- The same lock start_generation and the Stripe functions take: no charge races the new balance.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_owner::text, 0));
  select * into s from fluid_private.apple_subscriptions where original_transaction_id = p_original for update;
  if found then
    if s.owner_id <> p_owner then raise exception 'apple_other_workspace' using errcode = '42501'; end if;
    if s.environment <> p_environment then raise exception 'invalid_input' using errcode = '22023'; end if;
    if s.apple_signed_at <= p_signed_at then
      update fluid_private.apple_subscriptions
         set product_id = p_product, plan_id = p_plan, status = p_status,
             current_period_start = p_period_start, current_period_end = p_period_end,
             auto_renew = coalesce(p_auto_renew, auto_renew),
             pending_plan_id = case when p_auto_renew is null then pending_plan_id else p_pending_plan end,
             apple_signed_at = p_signed_at, updated_at = clock_timestamp()
       where original_transaction_id = p_original returning * into s;
      stored := true;
    end if;
  else
    if not exists (select 1 from public.workspaces w where w.id = p_owner and w.deletion_requested_at is null) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    -- A workspace pays one way at a time.
    if exists (select 1 from fluid_private.billing_subscriptions bs
                where bs.owner_id = p_owner and fluid_private.billing_subscription_live(bs)) then
      raise exception 'billing_active_stripe' using errcode = '55000';
    end if;
    insert into fluid_private.apple_subscriptions (original_transaction_id, owner_id, environment, product_id, plan_id,
        status, current_period_start, current_period_end, auto_renew, pending_plan_id, apple_signed_at)
      values (p_original, p_owner, p_environment, p_product, p_plan, p_status, p_period_start, p_period_end,
              coalesce(p_auto_renew, true), p_pending_plan, p_signed_at)
      returning * into s;
    stored := true;
  end if;

  -- Credits for this transaction, once: only for a paid period that is still running.
  if p_status in ('active', 'grace') and p_period_end > now()
     and not exists (select 1 from fluid_private.apple_transaction_grants g where g.transaction_id = p_transaction) then
    granted := fluid_private.billing_grant_store_period(p_owner, p_plan, p_period_start, p_period_end);
    outcome := granted ->> 'outcome';
    grant_credits := (granted ->> 'credits')::integer;
    insert into fluid_private.apple_transaction_grants (transaction_id, owner_id, original_transaction_id, plan_id, period_end, credits)
      values (p_transaction, p_owner, p_original, p_plan, p_period_end, grant_credits);
  end if;

  -- Leaves a paid plan only when no live subscription remains.
  a := fluid_private.ensure_credit_period(p_owner);
  return jsonb_build_object('stored', stored, 'live', fluid_private.apple_subscription_live(s), 'outcome', outcome,
                            'credits', grant_credits, 'accountPlanId', a.plan_id);
end $$;

-- The workspace an Apple subscription belongs to, or null when none has recorded it.
create function public.billing_apple_owner(p_original text) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.owner_id from fluid_private.apple_subscriptions s where s.original_transaction_id = p_original;
$$;

create function public.billing_apple_notification_seen(p_notification uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from fluid_private.apple_notifications n where n.notification_uuid = p_notification);
$$;

-- Records a notification once everything in it was applied. True when it was new.
create function public.billing_record_apple_notification(p_notification uuid, p_type text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_notification is null or p_type is null or length(p_type) not between 1 and 100 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into fluid_private.apple_notifications (notification_uuid, notification_type) values (p_notification, p_type)
    on conflict (notification_uuid) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

revoke all on function public.billing_apply_apple_transaction(uuid, text, text, text, text, text, timestamptz, timestamptz,
    text, boolean, text, timestamptz),
  public.billing_apple_owner(text), public.billing_apple_notification_seen(uuid),
  public.billing_record_apple_notification(uuid, text)
  from public, anon, authenticated;
grant execute on function public.billing_apply_apple_transaction(uuid, text, text, text, text, text, timestamptz, timestamptz,
    text, boolean, text, timestamptz),
  public.billing_apple_owner(text), public.billing_apple_notification_seen(uuid),
  public.billing_record_apple_notification(uuid, text)
  to service_role;

-- 4. What the billing routes and pages read ------------------------------------------------------

-- The body of 20261123100000_billing_pending_plan.sql with one addition, marked below.
create or replace function public.billing_owner_state(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c text; s fluid_private.billing_subscriptions;
begin
  if p_owner is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  select stripe_customer_id into c from fluid_private.billing_customers where owner_id = p_owner;
  select bs.* into s from fluid_private.billing_subscriptions bs where bs.owner_id = p_owner
   order by fluid_private.billing_subscription_live(bs) desc, bs.current_period_end desc limit 1;
  return jsonb_build_object(
    'customerId', c,
    'subscription', case when s.stripe_subscription_id is null then null else jsonb_build_object(
      'id', s.stripe_subscription_id, 'planId', s.plan_id, 'status', s.status,
      'cancelAtPeriodEnd', s.cancel_at_period_end, 'live', fluid_private.billing_subscription_live(s),
      'pendingPlanId', s.pending_plan_id) end,
    -- Added: whether the workspace pays through Apple.
    'appleLive', exists (select 1 from fluid_private.apple_subscriptions ap
                          where ap.owner_id = p_owner and fluid_private.apple_subscription_live(ap)));
end $$;
revoke all on function public.billing_owner_state(uuid) from public, anon, authenticated;
grant execute on function public.billing_owner_state(uuid) to service_role;

-- The body of 20261202120000_workspace_billing.sql with two additions, marked below: a live
-- Apple subscription shows as the subscription when no Stripe one is live, and "store" says
-- which one pays ("stripe", "apple", or null on Free).
create or replace function public.get_billing_summary(p_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o uuid := fluid_private.require_member(p_workspace_id); a public.credit_accounts;
  s fluid_private.billing_subscriptions; ap fluid_private.apple_subscriptions; w public.workspaces;
  subscription jsonb; store text;
begin
  a := fluid_private.ensure_credit_period(o);
  select * into strict w from public.workspaces where id = o;
  select bs.* into s from fluid_private.billing_subscriptions bs where bs.owner_id = o
   order by fluid_private.billing_subscription_live(bs) desc, bs.current_period_end desc limit 1;
  if s.stripe_subscription_id is not null and fluid_private.billing_subscription_live(s) then
    store := 'stripe';
    subscription := jsonb_build_object('planId', s.plan_id, 'status', s.status, 'cancelAtPeriodEnd', s.cancel_at_period_end,
                                       'currentPeriodEnd', s.current_period_end)
      || case when s.pending_plan_id is null then '{}'::jsonb else jsonb_build_object('pendingPlanId', s.pending_plan_id) end;
  else
    -- Added: the workspace's live Apple subscription, in the same shape. Apple's grace and retry
    -- periods read as Stripe's past_due (the plan stays while the payment is retried).
    select x.* into ap from fluid_private.apple_subscriptions x where x.owner_id = o
     order by fluid_private.apple_subscription_live(x) desc, x.current_period_end desc limit 1;
    if ap.original_transaction_id is not null and fluid_private.apple_subscription_live(ap) then
      store := 'apple';
      subscription := jsonb_build_object('planId', ap.plan_id,
                                         'status', case ap.status when 'active' then 'active' else 'past_due' end,
                                         'cancelAtPeriodEnd', not ap.auto_renew,
                                         'currentPeriodEnd', ap.current_period_end,
                                         'appleOriginalTransactionId', ap.original_transaction_id,
                                         'appleProductId', ap.product_id)
        || case when ap.pending_plan_id is null or ap.pending_plan_id = ap.plan_id then '{}'::jsonb
                else jsonb_build_object('pendingPlanId', ap.pending_plan_id) end;
    end if;
  end if;
  return jsonb_build_object(
    'planId', a.plan_id,
    'balance', fluid_private.credit_balance(o),
    'periodEnd', a.period_end,
    'subscription', subscription,
    'store', store,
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

commit;
