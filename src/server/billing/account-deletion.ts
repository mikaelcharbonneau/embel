import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountAdminClient } from "../account/admin";
import { logServerError } from "../http/errors";
import { supabaseBillingStore } from "./store";
import { stripeClient, type StripeClient } from "./stripe";

const ENDED = new Set(["canceled", "incomplete_expired"]);

/** Cancels at once every subscription of one Stripe customer that is not already over. */
async function cancelCustomerSubscriptions(stripe: StripeClient, customerId: string): Promise<number> {
  const subscriptions = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
  let cancelled = 0;
  for (const subscription of subscriptions.data) {
    if (ENDED.has(subscription.status)) continue;
    await stripe.subscriptions.cancel(subscription.id);
    cancelled += 1;
  }
  return cancelled;
}

/**
 * Before a workspace is deleted: cancels its Stripe subscriptions at once, so nobody keeps paying for a deleted
 * workspace. The caller has already checked that the deletion is allowed (the owner asked for it, or the
 * owner's account is being deleted). Best effort and logged: a failure never stops the deletion, and the webhook
 * cancels any subscription whose workspace is gone (webhook.ts, cancelOrphan). The Stripe customer and its
 * invoices stay with Stripe, the merchant of record. Answers how many subscriptions were cancelled.
 */
export async function cancelSubscriptionsForWorkspace(
  workspaceId: string,
  admin?: SupabaseClient,
  makeStripe: () => StripeClient = () => stripeClient(),
): Promise<number> {
  try {
    const { customerId } = await supabaseBillingStore(admin ?? accountAdminClient()).ownerState(workspaceId);
    if (!customerId) return 0;
    return await cancelCustomerSubscriptions(makeStripe(), customerId);
  } catch (error) {
    logServerError("workspace_deletion_billing_cancel", error);
    return 0;
  }
}

/**
 * Before an account is deleted: cancels the Stripe subscriptions of every workspace the person owns, so nobody
 * keeps paying for a workspace that goes with the account. A workspace that still has other members is left
 * alone: its plan is theirs too, and account deletion is refused while the person owns one (it must be
 * transferred or emptied first). Best effort and logged, like cancelSubscriptionsForWorkspace.
 */
export async function cancelSubscriptionsForDeletion(
  admin: SupabaseClient,
  personId: string,
  makeStripe: () => StripeClient = () => stripeClient(),
): Promise<number> {
  let owned;
  try {
    owned = await supabaseBillingStore(admin).ownedCustomers(personId);
  } catch (error) {
    logServerError("account_deletion_billing_cancel", error);
    return 0;
  }
  let stripe: StripeClient | null = null;
  let cancelled = 0;
  for (const { customerId, memberCount } of owned) {
    if (memberCount > 1) {
      logServerError("account_deletion_billing_shared_workspace", new Error("shared_workspace"));
      continue;
    }
    // One workspace failing does not keep the others from being cancelled.
    try {
      stripe ??= makeStripe();
      cancelled += await cancelCustomerSubscriptions(stripe, customerId);
    } catch (error) {
      logServerError("account_deletion_billing_cancel", error);
    }
  }
  return cancelled;
}
