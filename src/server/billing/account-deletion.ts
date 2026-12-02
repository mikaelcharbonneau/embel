import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountAdminClient } from "../account/admin";
import { logServerError } from "../http/errors";
import { supabaseBillingStore } from "./store";
import { stripeClient, type StripeClient } from "./stripe";

const ENDED = new Set(["canceled", "incomplete_expired"]);

/**
 * Before a workspace is deleted, on its own or with its owner's account: cancels its Stripe subscriptions at once,
 * so nobody keeps paying for a deleted workspace. The caller has already checked that the deletion is allowed (the
 * owner asked for it; an account is deleted only once none of the workspaces it owns has other members). Best effort
 * and logged: a failure never stops the deletion, and the webhook cancels any subscription whose workspace is gone
 * (webhook.ts, cancelOrphan). The Stripe customer and its invoices stay with Stripe, the merchant of record.
 * Answers how many subscriptions were cancelled.
 */
export async function cancelSubscriptionsForDeletion(
  admin: SupabaseClient,
  workspaceId: string,
  makeStripe: () => StripeClient = () => stripeClient(),
): Promise<number> {
  try {
    const { customerId } = await supabaseBillingStore(admin).ownerState(workspaceId);
    if (!customerId) return 0;
    const stripe = makeStripe();
    const subscriptions = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
    let cancelled = 0;
    for (const subscription of subscriptions.data) {
      if (ENDED.has(subscription.status)) continue;
      await stripe.subscriptions.cancel(subscription.id);
      cancelled += 1;
    }
    return cancelled;
  } catch (error) {
    logServerError("deletion_billing_cancel", error);
    return 0;
  }
}

/** The same for one workspace with the server's own key: for code that deletes a workspace and holds no client. */
export async function cancelSubscriptionsForWorkspace(
  workspaceId: string,
  makeStripe: () => StripeClient = () => stripeClient(),
): Promise<number> {
  let admin: SupabaseClient;
  try {
    admin = accountAdminClient();
  } catch (error) {
    logServerError("deletion_billing_cancel", error);
    return 0;
  }
  return cancelSubscriptionsForDeletion(admin, workspaceId, makeStripe);
}
