import "server-only";
import type Stripe from "stripe";
import { PLAN_CATALOG, type PaidPlanId } from "@/domain/billing";
import { ApiError, logServerError } from "../http/errors";
import type { BillingStore } from "./store";
import type { StripeClient } from "./stripe";
import type { WorkspaceBilling } from "./workspace";

export type BillingDependencies = { stripe: StripeClient; store: BillingStore; origin: string };

/** The active monthly price of a plan, found by its lookup key (scripts/stripe/ensure-products.mjs). */
export async function priceForPlan(stripe: StripeClient, plan: PaidPlanId): Promise<Stripe.Price> {
  const lookupKey = PLAN_CATALOG[plan].lookupKey!;
  const prices = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  const price = prices.data[0];
  if (!price || price.lookup_key !== lookupKey || price.recurring?.interval !== "month") {
    throw new ApiError("integration_unavailable");
  }
  return price;
}

/** The workspace a Stripe customer pays for, as its metadata names it. `embel_owner_id` is the key the webhook
 * reads (billing rows call the workspace their owner); `embel_workspace_id` says the same for people reading
 * the Stripe dashboard. */
export function workspaceMetadata(workspaceId: string) {
  return { embel_owner_id: workspaceId, embel_workspace_id: workspaceId };
}

/** The workspace's Stripe customer, created once: one customer per workspace, with the owner's email for
 * receipts. The Stripe idempotency key makes two simultaneous first checkouts create the same customer;
 * the database keeps the first. */
export async function customerForWorkspace(
  { stripe, store }: BillingDependencies,
  workspace: WorkspaceBilling,
  existing: string | null,
): Promise<string> {
  if (existing) return existing;
  const customer = await stripe.customers.create(
    { ...(workspace.email ? { email: workspace.email } : {}), metadata: workspaceMetadata(workspace.id) },
    { idempotencyKey: `embel-customer-${workspace.id}` },
  );
  return store.linkCustomer(workspace.id, customer.id);
}

function checkedUrl(url: string | null | undefined): string {
  if (!url) throw new ApiError("integration_unavailable");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new ApiError("integration_unavailable");
  return parsed.href;
}

/** Stripe's page size limit. One workspace has at most a handful of open sessions (each new
 * checkout closes the earlier ones, and Stripe closes a session by itself after a day). */
const OPEN_SESSIONS_PAGE = 100;

/**
 * Closes the customer's Checkout pages that are still open, so that only the one about to be
 * created can be paid: two pages opened before either was paid would otherwise make two
 * subscriptions. The rule is that a new page is opened only when no earlier one can still be paid:
 * - the open pages cannot be listed, or one can neither be closed nor shown to be closed:
 *   `integration_unavailable` (503, nothing was opened, trying again is safe);
 * - a page turns out to be paid already (the person finished it a moment ago): `billing_pending`,
 *   the same answer as for a first payment that is still being confirmed.
 */
export async function expireOpenCheckouts(stripe: StripeClient, customer: string): Promise<void> {
  let open: Stripe.ApiList<Stripe.Checkout.Session>;
  try {
    open = await stripe.checkout.sessions.list({ customer, status: "open", limit: OPEN_SESSIONS_PAGE });
  } catch (error) {
    logServerError("billing_open_checkouts_list_failed", error);
    throw new ApiError("integration_unavailable");
  }
  for (const session of open.data) {
    try {
      await stripe.checkout.sessions.expire(session.id);
    } catch (error) {
      // Stripe refuses to expire a page that is no longer open. Read what it became.
      let status: string | null = null;
      try {
        status = (await stripe.checkout.sessions.retrieve(session.id)).status;
      } catch {
        /* Unknown: handled below as "may still be open". */
      }
      if (status === "expired") continue;
      if (status === "complete") throw new ApiError("billing_pending");
      logServerError("billing_open_checkout_expire_failed", error);
      throw new ApiError("integration_unavailable");
    }
  }
  // More than one page of open sessions: the rest may still be payable. The next try closes them.
  if (open.has_more) throw new ApiError("integration_unavailable");
}

/**
 * A Stripe-hosted Checkout page for a paid plan of one workspace, with Managed Payments on (Stripe is the
 * merchant of record and handles tax). One click on the Plans page starts it; only the workspace's owner
 * reaches it (authorizeWorkspaceBilling). Parameters that Managed Payments controls itself (automatic_tax,
 * payment_method_types, customer_update, tax_id_collection, invoice_creation and the like) are deliberately
 * absent.
 */
export async function startCheckout(
  deps: BillingDependencies,
  workspace: WorkspaceBilling,
  plan: PaidPlanId,
): Promise<string> {
  const state = await deps.store.ownerState(workspace.id);
  // A workspace pays one way at a time: one paying through Apple changes its plan on the iPhone or iPad.
  if (state.appleLive) throw new ApiError("billing_active_apple");
  if (state.googleLive) throw new ApiError("billing_active_google");
  // One subscription per workspace: plan changes and cancellation go through Manage.
  if (state.subscription?.live) throw new ApiError("billing_active");
  // A subscription whose first payment Stripe is still confirming is not live yet, but it becomes
  // live by itself (or expires within a day): a second checkout now would pay for a second one.
  // The guard lives here and not in the database on purpose: the webhook must always be able to
  // save what Stripe reports, so nothing in billing_apply_subscription may refuse a row.
  if (state.subscription?.status === "incomplete") throw new ApiError("billing_pending");
  const [customer, price] = await Promise.all([
    customerForWorkspace(deps, workspace, state.customerId),
    priceForPlan(deps.stripe, plan),
  ]);
  // One request at a time per workspace: two in the same instant would both find no open page and
  // each open one. The second is refused; the claim ends by itself if this request never returns.
  if (!(await deps.store.claimCheckout(workspace.id))) throw new ApiError("checkout_opening");
  let session: Stripe.Checkout.Session;
  try {
    // A workspace that had no Stripe customer until now has no earlier page to close.
    if (state.customerId) await expireOpenCheckouts(deps.stripe, customer);
    const metadata = { ...workspaceMetadata(workspace.id), embel_plan: plan };
    session = await deps.stripe.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: workspace.id,
      line_items: [{ price: price.id, quantity: 1 }],
      managed_payments: { enabled: true },
      metadata,
      subscription_data: { metadata },
      success_url: `${deps.origin}/plans?checkout=success`,
      cancel_url: `${deps.origin}/plans?checkout=cancelled`,
    });
  } finally {
    // The page exists (or nothing was opened): the next request closes it like any earlier page.
    await deps.store.releaseCheckout(workspace.id).catch((error: unknown) => {
      logServerError("billing_release_checkout_failed", error);
    });
  }
  return checkedUrl(session.url);
}

/**
 * The Stripe customer portal of one workspace (its owner only, as for Checkout): cancel at period end,
 * switch between Pro and Studio (a larger plan at once, a smaller one from the next renewal), update the
 * payment method and see invoices (Managed Payments supports the portal; customers can also manage the same
 * subscription from Link). With `plan`, it opens straight on the confirmation of that plan change. With
 * `cancel`, it opens straight on cancelling the plan at the end of the paid period: the portal home does
 * not offer cancellation for Managed Payments subscriptions.
 */
export async function startPortal(
  deps: BillingDependencies,
  workspaceId: string,
  plan?: PaidPlanId,
  cancel = false,
): Promise<string> {
  const state = await deps.store.ownerState(workspaceId);
  if (state.appleLive && !state.subscription?.live) throw new ApiError("billing_active_apple");
  if (state.googleLive && !state.subscription?.live) throw new ApiError("billing_active_google");
  if (!state.customerId) throw new ApiError("not_found");
  const returnUrl = `${deps.origin}/plans`;
  let flow: Stripe.BillingPortal.SessionCreateParams.FlowData | undefined;
  const subscription = state.subscription;
  if (cancel) {
    if (!subscription?.live || subscription.cancelAtPeriodEnd) throw new ApiError("conflict");
    flow = {
      type: "subscription_cancel",
      subscription_cancel: { subscription: subscription.id },
      after_completion: { type: "redirect", redirect: { return_url: `${returnUrl}?portal=updated` } },
    };
  } else if (plan && subscription?.live && subscription.planId !== plan && !subscription.pendingPlanId) {
    // With a plan change already waiting for the renewal, the portal home is where it is
    // changed or undone: a second confirmation on top of Stripe's schedule is not offered.
    const [current, price] = await Promise.all([
      deps.stripe.subscriptions.retrieve(subscription.id),
      priceForPlan(deps.stripe, plan),
    ]);
    const item = current.items.data[0];
    if (!item || current.items.data.length !== 1) throw new ApiError("conflict");
    flow = {
      type: "subscription_update_confirm",
      subscription_update_confirm: { subscription: current.id, items: [{ id: item.id, price: price.id, quantity: 1 }] },
      after_completion: { type: "redirect", redirect: { return_url: `${returnUrl}?portal=updated` } },
    };
  }
  const session = await deps.stripe.billingPortal.sessions.create({
    customer: state.customerId,
    return_url: returnUrl,
    ...(flow ? { flow_data: flow } : {}),
  });
  return checkedUrl(session.url);
}
