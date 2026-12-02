import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logServerError } from "../http/errors";
import { supabaseBillingStore } from "./store";
import { stripeClient, type StripeClient } from "./stripe";

/**
 * After a workspace changes owner: its Stripe customer's email becomes the new owner's, so receipts and Stripe's own
 * messages reach the person who now manages billing. Best effort and logged: the transfer has already happened and
 * stands either way. Returns whether the customer was updated (false when the workspace never had one).
 */
export async function followOwnerEmail(
  admin: SupabaseClient,
  workspaceId: string,
  email: string | null,
  makeStripe: () => StripeClient = () => stripeClient(),
): Promise<boolean> {
  if (!email) return false;
  try {
    const { customerId } = await supabaseBillingStore(admin).ownerState(workspaceId);
    if (!customerId) return false;
    await makeStripe().customers.update(customerId, { email });
    return true;
  } catch (error) {
    logServerError("workspace_transfer_billing_email", error);
    return false;
  }
}
