-- Paid plans bought in the Android app with Google Play Billing (docs/google-billing.md).
--
-- Google Play follows the rules Apple's In-App Purchase set the day before
-- (20261208170000_apple_billing.sql, docs/apple-billing.md): a plan belongs to a workspace,
-- whoever pays for it, and its credits follow the Stripe rules through the shared
-- fluid_private.billing_grant_store_period.
--   * The server never takes the app's word: it reads each purchase from Google's Play
--     Developer API (purchases.subscriptionsv2) and records what Google says.
--   * A Google subscription is stored by its purchase token. A plan change gives a new token
--     whose linked_purchase_token names the old one; the old row is then marked replaced.
--   * Each Google order (a purchase, a renewal, an upgrade) is applied once
--     (google_order_grants, keyed by Google's order id), with the same outcomes as Apple: a new
--     period sets the balance to the plan's allowance, the period already granted adds only the
--     difference, an earlier period changes nothing.
--   * A workspace pays one way at a time: a new Google subscription is refused for a workspace
--     with a live Stripe (billing_active_stripe) or Apple (billing_active_apple) subscription; a
--     new Apple one is refused for a workspace paying through Google (billing_active_google);
--     Checkout refuses one paying through Google (billing_owner_state's googleLive).
--   * A Google subscription belongs to the workspace that first recorded it (the purchase's
--     obfuscated account id): google_other_workspace otherwise.
--
-- New, for the server only (service_role): billing_apply_google_purchase, billing_google_owner,
-- billing_google_notification_seen, billing_record_google_notification.
-- Changed: billing_has_live_subscription (counts Google), billing_apply_apple_transaction
-- (refuses a workspace paying through Google), billing_owner_state (adds googleLive),
-- get_billing_summary(uuid) (a Google subscription shows like the others; "store" can be
-- "google"). Every other function keeps its body.
--
-- No data changes. Deploy the app before applying this, or together: the website's strict
-- summary check accepts "google" and googleProductId from this release on.
--
-- Rollback (deploy the previous app release first): re-run the four changed functions from
-- 20261208170000_apple_billing.sql with their revokes and grants; then drop the four new
-- functions, fluid_private.google_subscription_live and the three google_* tables.

begin;

-- 1. Records ---------------------------------------------------------------------------------

-- One row per Google Play purchase token, as last read from Google. google_synced_at orders
-- the reads: an older read never overwrites a newer one.
create table fluid_private.google_subscriptions (
  purchase_token text primary key check (purchase_token ~ '^[A-Za-z0-9._:-]+$' and length(purchase_token) between 10 and 1000),
  owner_id uuid not null references public.workspaces (id) on delete cascade,
  -- A purchase by a license tester (Google charges nothing).
  test_purchase boolean not null,
  product_id text not null check (length(product_id) between 1 and 200),
  plan_id text not null references fluid_private.plans (id) check (plan_id <> 'free'),
  -- active: paid until current_period_end (also when cancelled, until then); grace: Google's
  -- grace period (the plan stays while Google retries); hold: account hold (Google retries,
  -- the plan is paused); paused, expired: not paying; replaced: a plan change moved it to a
  -- new purchase token.
  status text not null check (status in ('active', 'grace', 'hold', 'paused', 'expired', 'replaced')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  auto_renew boolean not null default true,
  pending_plan_id text references fluid_private.plans (id) check (pending_plan_id is null or pending_plan_id <> 'free'),
  linked_purchase_token text check (linked_purchase_token is null
    or (linked_purchase_token ~ '^[A-Za-z0-9._:-]+$' and length(linked_purchase_token) between 10 and 1000)),
  google_synced_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index google_subscriptions_owner on fluid_private.google_subscriptions (owner_id);

-- One row per Google order that was considered for credits, granted or not.
create table fluid_private.google_order_grants (
  order_id text primary key check (order_id ~ '^[A-Za-z0-9._:-]{1,200}$'),
  owner_id uuid not null references public.workspaces (id) on delete cascade,
  purchase_token text not null,
  plan_id text not null references fluid_private.plans (id),
  period_end timestamptz not null,
  credits integer not null,
  created_at timestamptz not null default clock_timestamp()
);
create index google_order_grants_owner on fluid_private.google_order_grants (owner_id);

-- Real-time developer notifications already applied (their Pub/Sub message id and type only).
create table fluid_private.google_notifications (
  message_id text primary key check (message_id ~ '^[A-Za-z0-9._:-]{1,200}$'),
  notification_type text not null check (length(notification_type) between 1 and 100),
  created_at timestamptz not null default clock_timestamp()
);

alter table fluid_private.google_subscriptions enable row level security;
alter table fluid_private.google_order_grants enable row level security;
alter table fluid_private.google_notifications enable row level security;
revoke all on fluid_private.google_subscriptions, fluid_private.google_order_grants,
  fluid_private.google_notifications
  from public, anon, authenticated, service_role;

-- 2. Shared rules ------------------------------------------------------------------------------

-- A Google subscription that still pays for its plan. Google ends one with a notification; if
-- that were missed, a status stops counting some time after the period it was read for: 3
-- days for active (a renewal not heard of) and 30 days for grace (Google's longest grace
-- period). Account hold, paused, expired and replaced never count.
create function fluid_private.google_subscription_live(s fluid_private.google_subscriptions) returns boolean
language sql stable set search_path = '' as $$
  select case s.status
           when 'active' then s.current_period_end > now() - interval '3 days'
           when 'grace' then s.current_period_end > now() - interval '30 days'
           else false end;
$$;
revoke all on function fluid_private.google_subscription_live(fluid_private.google_subscriptions) from public, anon, authenticated, service_role;

-- Changed: a Google subscription counts too.
create or replace function fluid_private.billing_has_live_subscription(p_owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from fluid_private.billing_subscriptions s
                  where s.owner_id = p_owner and fluid_private.billing_subscription_live(s))
      or exists (select 1 from fluid_private.apple_subscriptions s
                  where s.owner_id = p_owner and fluid_private.apple_subscription_live(s))
      or exists (select 1 from fluid_private.google_subscriptions s
                  where s.owner_id = p_owner and fluid_private.google_subscription_live(s));
$$;
revoke all on function fluid_private.billing_has_live_subscription(uuid) from public, anon, authenticated, service_role;

-- 3. Server functions --------------------------------------------------------------------------

-- Saves a Google subscription as the server just read it from Google's Play Developer API (for
-- a purchase the app sent, or a real-time developer notification) and grants the credits of
-- its latest order, once. p_order is null when Google names no order: nothing is granted.
create function public.billing_apply_google_purchase(
  p_owner uuid, p_token text, p_linked_token text, p_order text, p_product text, p_plan text,
  p_test boolean, p_period_start timestamptz, p_period_end timestamptz, p_status text,
  p_auto_renew boolean, p_pending_plan text, p_synced_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s fluid_private.google_subscriptions; linked fluid_private.google_subscriptions; a public.credit_accounts;
  stored boolean := false; granted jsonb; grant_credits integer := 0; outcome text := 'not_granted';
begin
  -- Postgres regular expressions repeat at most 255 times, so the token lengths are checked apart.
  if p_owner is null or p_token is null or p_token !~ '^[A-Za-z0-9._:-]+$' or length(p_token) not between 10 and 1000
     or (p_linked_token is not null and (p_linked_token !~ '^[A-Za-z0-9._:-]+$'
         or length(p_linked_token) not between 10 and 1000 or p_linked_token = p_token))
     or (p_order is not null and p_order !~ '^[A-Za-z0-9._:-]{1,200}$')
     or p_product is null or length(p_product) not between 1 and 200 or p_plan is null or p_test is null
     or p_period_start is null or p_period_end is null or p_period_end <= p_period_start
     or p_status is null or p_status not in ('active', 'grace', 'hold', 'paused', 'expired')
     or p_auto_renew is null or p_synced_at is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_plan = 'free' or not exists (select 1 from fluid_private.plans where id = p_plan) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_pending_plan is not null
     and (p_pending_plan = 'free' or not exists (select 1 from fluid_private.plans where id = p_pending_plan)) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- The same lock start_generation and the other billing functions take.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('embel_generation:' || p_owner::text, 0));
  select * into s from fluid_private.google_subscriptions where purchase_token = p_token for update;
  if found then
    if s.owner_id <> p_owner then raise exception 'google_other_workspace' using errcode = '42501'; end if;
    if s.test_purchase <> p_test then raise exception 'invalid_input' using errcode = '22023'; end if;
    -- A replaced token stays replaced: the new token carries the subscription.
    if s.google_synced_at <= p_synced_at and s.status <> 'replaced' then
      update fluid_private.google_subscriptions
         set product_id = p_product, plan_id = p_plan, status = p_status,
             current_period_start = p_period_start, current_period_end = p_period_end,
             auto_renew = p_auto_renew, pending_plan_id = p_pending_plan,
             linked_purchase_token = coalesce(p_linked_token, linked_purchase_token),
             google_synced_at = p_synced_at, updated_at = clock_timestamp()
       where purchase_token = p_token returning * into s;
      stored := true;
    end if;
  else
    if not exists (select 1 from public.workspaces w where w.id = p_owner and w.deletion_requested_at is null) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if p_linked_token is not null then
      select * into linked from fluid_private.google_subscriptions where purchase_token = p_linked_token for update;
      if found and linked.owner_id <> p_owner then
        raise exception 'google_other_workspace' using errcode = '42501';
      end if;
    end if;
    -- A workspace pays one way at a time.
    if exists (select 1 from fluid_private.billing_subscriptions bs
                where bs.owner_id = p_owner and fluid_private.billing_subscription_live(bs)) then
      raise exception 'billing_active_stripe' using errcode = '55000';
    end if;
    if exists (select 1 from fluid_private.apple_subscriptions ap
                where ap.owner_id = p_owner and fluid_private.apple_subscription_live(ap)) then
      raise exception 'billing_active_apple' using errcode = '55000';
    end if;
    insert into fluid_private.google_subscriptions (purchase_token, owner_id, test_purchase, product_id, plan_id, status,
        current_period_start, current_period_end, auto_renew, pending_plan_id, linked_purchase_token, google_synced_at)
      values (p_token, p_owner, p_test, p_product, p_plan, p_status, p_period_start, p_period_end, p_auto_renew,
              p_pending_plan, p_linked_token, p_synced_at)
      returning * into s;
    stored := true;
  end if;

  -- A plan change: the subscription moved to this token, so the old one no longer pays.
  if p_linked_token is not null then
    update fluid_private.google_subscriptions
       set status = 'replaced', updated_at = clock_timestamp()
     where purchase_token = p_linked_token and owner_id = p_owner and status <> 'replaced';
  end if;

  -- Credits for this order, once: only for a paid period that is still running.
  if p_order is not null and s.status in ('active', 'grace') and p_period_end > now()
     and not exists (select 1 from fluid_private.google_order_grants g where g.order_id = p_order) then
    granted := fluid_private.billing_grant_store_period(p_owner, p_plan, p_period_start, p_period_end);
    outcome := granted ->> 'outcome';
    grant_credits := (granted ->> 'credits')::integer;
    insert into fluid_private.google_order_grants (order_id, owner_id, purchase_token, plan_id, period_end, credits)
      values (p_order, p_owner, p_token, p_plan, p_period_end, grant_credits);
  end if;

  -- Leaves a paid plan only when no live subscription remains.
  a := fluid_private.ensure_credit_period(p_owner);
  return jsonb_build_object('stored', stored, 'live', fluid_private.google_subscription_live(s), 'outcome', outcome,
                            'credits', grant_credits, 'accountPlanId', a.plan_id);
end $$;

-- The workspace a Google purchase token belongs to, or null when none has recorded it.
create function public.billing_google_owner(p_token text) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.owner_id from fluid_private.google_subscriptions s where s.purchase_token = p_token;
$$;

create function public.billing_google_notification_seen(p_message text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from fluid_private.google_notifications n where n.message_id = p_message);
$$;

-- Records a notification once everything in it was applied. True when it was new.
create function public.billing_record_google_notification(p_message text, p_type text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if p_message is null or p_message !~ '^[A-Za-z0-9._:-]{1,200}$'
     or p_type is null or length(p_type) not between 1 and 100 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into fluid_private.google_notifications (message_id, notification_type) values (p_message, p_type)
    on conflict (message_id) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

revoke all on function public.billing_apply_google_purchase(uuid, text, text, text, text, text, boolean, timestamptz,
    timestamptz, text, boolean, text, timestamptz),
  public.billing_google_owner(text), public.billing_google_notification_seen(text),
  public.billing_record_google_notification(text, text)
  from public, anon, authenticated;
grant execute on function public.billing_apply_google_purchase(uuid, text, text, text, text, text, boolean, timestamptz,
    timestamptz, text, boolean, text, timestamptz),
  public.billing_google_owner(text), public.billing_google_notification_seen(text),
  public.billing_record_google_notification(text, text)
  to service_role;

-- The body of 20261208170000_apple_billing.sql with one addition, marked below.
create or replace function public.billing_apply_apple_transaction(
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
    -- Added: nor through Google Play.
    if exists (select 1 from fluid_private.google_subscriptions gs
                where gs.owner_id = p_owner and fluid_private.google_subscription_live(gs)) then
      raise exception 'billing_active_google' using errcode = '55000';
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
revoke all on function public.billing_apply_apple_transaction(uuid, text, text, text, text, text, timestamptz, timestamptz,
    text, boolean, text, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_apply_apple_transaction(uuid, text, text, text, text, text, timestamptz, timestamptz,
    text, boolean, text, timestamptz) to service_role;

-- 4. What the billing routes and pages read ------------------------------------------------------

-- The body of 20261208170000_apple_billing.sql with one addition, marked below.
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
    'appleLive', exists (select 1 from fluid_private.apple_subscriptions ap
                          where ap.owner_id = p_owner and fluid_private.apple_subscription_live(ap)),
    -- Added: whether the workspace pays through Google Play.
    'googleLive', exists (select 1 from fluid_private.google_subscriptions gs
                           where gs.owner_id = p_owner and fluid_private.google_subscription_live(gs)));
end $$;
revoke all on function public.billing_owner_state(uuid) from public, anon, authenticated;
grant execute on function public.billing_owner_state(uuid) to service_role;

-- The body of 20261208170000_apple_billing.sql with one addition, marked below: a live Google
-- subscription shows as the subscription when no Stripe or Apple one is live ("store": "google").
create or replace function public.get_billing_summary(p_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o uuid := fluid_private.require_member(p_workspace_id); a public.credit_accounts;
  s fluid_private.billing_subscriptions; ap fluid_private.apple_subscriptions; gs fluid_private.google_subscriptions;
  w public.workspaces; subscription jsonb; store text;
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
    -- The workspace's live Apple subscription, in the same shape. Apple's grace and retry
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
    else
      -- Added: the workspace's live Google subscription, in the same shape (grace reads as past_due).
      select x.* into gs from fluid_private.google_subscriptions x where x.owner_id = o
       order by fluid_private.google_subscription_live(x) desc, x.current_period_end desc limit 1;
      if gs.purchase_token is not null and fluid_private.google_subscription_live(gs) then
        store := 'google';
        subscription := jsonb_build_object('planId', gs.plan_id,
                                           'status', case gs.status when 'active' then 'active' else 'past_due' end,
                                           'cancelAtPeriodEnd', not gs.auto_renew,
                                           'currentPeriodEnd', gs.current_period_end,
                                           'googleProductId', gs.product_id)
          || case when gs.pending_plan_id is null or gs.pending_plan_id = gs.plan_id then '{}'::jsonb
                  else jsonb_build_object('pendingPlanId', gs.pending_plan_id) end;
      end if;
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
