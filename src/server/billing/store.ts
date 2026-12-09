import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { PaidPlanId } from "@/domain/billing";
import { ApiError } from "../http/errors";

/** The billing records, through the server-only database functions (service_role). Billing belongs to a
 * workspace: every `ownerId` here is a workspace id (the rows' `owner_id`), never a person's. */
export interface BillingStore {
  ownerState(ownerId: string): Promise<BillingOwnerState>;
  linkCustomer(ownerId: string, customerId: string): Promise<string>;
  ownerForCustomer(customerId: string): Promise<string | null>;
  eventSeen(eventId: string): Promise<boolean>;
  recordEvent(eventId: string, type: string): Promise<void>;
  /** `planLowered`: the plan of a live subscription dropped inside one paid period. */
  applySubscription(state: SubscriptionState): Promise<{ live: boolean; planLowered: boolean }>;
  /** Takes the workspace's short Checkout claim. False when another request for the same workspace holds it. */
  claimCheckout(ownerId: string): Promise<boolean>;
  releaseCheckout(ownerId: string): Promise<void>;
  liveSubscriptionCount(ownerId: string): Promise<number>;
  /** Saves an Apple subscription and grants its transaction's credits once (docs/apple-billing.md). Refusals:
   * `apple_other_workspace`, `billing_active_stripe`, `billing_active_google`, `not_found` (the workspace is gone). */
  applyAppleTransaction(record: AppleTransactionRecord): Promise<void>;
  /** The workspace an Apple subscription belongs to, or null when none has recorded it. */
  appleOwner(originalTransactionId: string): Promise<string | null>;
  appleNotificationSeen(notificationId: string): Promise<boolean>;
  recordAppleNotification(notificationId: string, type: string): Promise<void>;
  /** Saves a Google Play subscription and grants its order's credits once (docs/google-billing.md). Refusals:
   * `google_other_workspace`, `billing_active_stripe`, `billing_active_apple`, `not_found` (the workspace is gone). */
  applyGooglePurchase(record: GooglePurchaseRecord): Promise<void>;
  /** The workspace a Google purchase token belongs to, or null when none has recorded it. */
  googleOwner(purchaseToken: string): Promise<string | null>;
  googleNotificationSeen(messageId: string): Promise<boolean>;
  recordGoogleNotification(messageId: string, type: string): Promise<void>;
  applyInvoice(input: {
    ownerId: string;
    invoiceId: string;
    subscriptionId: string;
    planId: PaidPlanId;
    periodStart: Date;
    periodEnd: Date;
  }): Promise<void>;
}

export type SubscriptionState = {
  ownerId: string;
  subscriptionId: string;
  customerId: string;
  planId: PaidPlanId;
  status: string;
  periodStart: Date;
  periodEnd: Date;
  cancelAtPeriodEnd: boolean;
  /** The plan Stripe has scheduled for the next renewal, when it differs from `planId`. */
  pendingPlanId: PaidPlanId | null;
  syncedAt: Date;
};

/** One verified Apple subscription transaction, as the database records it. `autoRenew` and `pendingPlanId`
 * come from Apple's renewal information; `autoRenew` is null when there was none (a transaction the app sent),
 * and the stored values stay. */
export type AppleTransactionRecord = {
  ownerId: string;
  environment: "Production" | "Sandbox" | "Xcode";
  originalTransactionId: string;
  transactionId: string;
  productId: string;
  planId: PaidPlanId;
  periodStart: Date;
  periodEnd: Date;
  status: "active" | "grace" | "retry" | "expired" | "revoked";
  autoRenew: boolean | null;
  pendingPlanId: PaidPlanId | null;
  signedAt: Date;
};

/** One Google Play subscription as the server just read it from Google's Play Developer API. `orderId` is
 * Google's latest successful order, which grants credits once; null when Google names none. */
export type GooglePurchaseRecord = {
  ownerId: string;
  purchaseToken: string;
  linkedPurchaseToken: string | null;
  orderId: string | null;
  productId: string;
  planId: PaidPlanId;
  testPurchase: boolean;
  periodStart: Date;
  periodEnd: Date;
  status: "active" | "grace" | "hold" | "paused" | "expired";
  autoRenew: boolean;
  pendingPlanId: PaidPlanId | null;
  syncedAt: Date;
};

const ownerStateSchema = z.object({
  customerId: z.string().nullable().optional(),
  subscription: z
    .object({
      id: z.string(),
      planId: z.string(),
      status: z.string(),
      cancelAtPeriodEnd: z.boolean(),
      live: z.boolean(),
      pendingPlanId: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  appleLive: z.boolean().optional(),
  googleLive: z.boolean().optional(),
});
export type BillingOwnerState = {
  customerId: string | null;
  subscription: z.infer<typeof ownerStateSchema>["subscription"];
  /** The workspace pays through Apple (a live Apple subscription). */
  appleLive?: boolean;
  /** The workspace pays through Google Play (a live Google subscription). */
  googleLive?: boolean;
};

function failure(step: string, error: { code?: string } | null) {
  if (!error) return;
  throw Object.assign(new Error(`billing_${step}`), { code: typeof error.code === "string" ? error.code : undefined });
}

export function supabaseBillingStore(admin: SupabaseClient): BillingStore {
  return {
    async ownerState(ownerId) {
      const { data, error } = await admin.rpc("billing_owner_state", { p_owner: ownerId });
      failure("owner_state", error);
      const parsed = ownerStateSchema.parse(data ?? {});
      return {
        customerId: parsed.customerId ?? null,
        subscription: parsed.subscription ?? null,
        appleLive: parsed.appleLive === true,
        googleLive: parsed.googleLive === true,
      };
    },
    async linkCustomer(ownerId, customerId) {
      const { data, error } = await admin.rpc("billing_link_customer", { p_owner: ownerId, p_customer: customerId });
      failure("link_customer", error);
      return z.string().parse(data);
    },
    async ownerForCustomer(customerId) {
      const { data, error } = await admin.rpc("billing_owner_for_customer", { p_customer: customerId });
      failure("owner_for_customer", error);
      return z
        .uuid()
        .nullable()
        .parse(data ?? null);
    },
    async eventSeen(eventId) {
      const { data, error } = await admin.rpc("billing_event_seen", { p_event: eventId });
      failure("event_seen", error);
      return data === true;
    },
    async recordEvent(eventId, type) {
      const { error } = await admin.rpc("billing_record_event", { p_event: eventId, p_type: type });
      failure("record_event", error);
    },
    async applySubscription(state) {
      const { data, error } = await admin.rpc("billing_apply_subscription", {
        p_owner: state.ownerId,
        p_subscription: state.subscriptionId,
        p_customer: state.customerId,
        p_plan: state.planId,
        p_status: state.status,
        p_period_start: state.periodStart.toISOString(),
        p_period_end: state.periodEnd.toISOString(),
        p_cancel_at_period_end: state.cancelAtPeriodEnd,
        p_synced_at: state.syncedAt.toISOString(),
        p_pending_plan: state.pendingPlanId,
      });
      failure("apply_subscription", error);
      const applied = z.object({ live: z.boolean(), planLowered: z.boolean().optional() }).parse(data);
      return { live: applied.live, planLowered: applied.planLowered === true };
    },
    async claimCheckout(ownerId) {
      const { data, error } = await admin.rpc("billing_claim_checkout", { p_owner: ownerId });
      failure("claim_checkout", error);
      return data === true;
    },
    async releaseCheckout(ownerId) {
      const { error } = await admin.rpc("billing_release_checkout", { p_owner: ownerId });
      failure("release_checkout", error);
    },
    async liveSubscriptionCount(ownerId) {
      const { data, error } = await admin.rpc("billing_live_subscription_count", { p_owner: ownerId });
      failure("live_subscription_count", error);
      return z.number().int().parse(data);
    },
    async applyAppleTransaction(record) {
      const { error } = await admin.rpc("billing_apply_apple_transaction", {
        p_owner: record.ownerId,
        p_environment: record.environment,
        p_original: record.originalTransactionId,
        p_transaction: record.transactionId,
        p_product: record.productId,
        p_plan: record.planId,
        p_period_start: record.periodStart.toISOString(),
        p_period_end: record.periodEnd.toISOString(),
        p_status: record.status,
        p_auto_renew: record.autoRenew,
        p_pending_plan: record.pendingPlanId,
        p_signed_at: record.signedAt.toISOString(),
      });
      if (error) {
        const message = typeof error.message === "string" ? error.message : "";
        if (message.includes("apple_other_workspace")) throw new ApiError("apple_other_workspace");
        if (message.includes("billing_active_stripe")) throw new ApiError("billing_active_stripe");
        if (message.includes("billing_active_google")) throw new ApiError("billing_active_google");
        if (error.code === "P0002") throw new ApiError("not_found");
      }
      failure("apply_apple_transaction", error);
    },
    async appleOwner(originalTransactionId) {
      const { data, error } = await admin.rpc("billing_apple_owner", { p_original: originalTransactionId });
      failure("apple_owner", error);
      return z
        .uuid()
        .nullable()
        .parse(data ?? null);
    },
    async appleNotificationSeen(notificationId) {
      const { data, error } = await admin.rpc("billing_apple_notification_seen", { p_notification: notificationId });
      failure("apple_notification_seen", error);
      return data === true;
    },
    async recordAppleNotification(notificationId, type) {
      const { error } = await admin.rpc("billing_record_apple_notification", {
        p_notification: notificationId,
        p_type: type,
      });
      failure("record_apple_notification", error);
    },
    async applyGooglePurchase(record) {
      const { error } = await admin.rpc("billing_apply_google_purchase", {
        p_owner: record.ownerId,
        p_token: record.purchaseToken,
        p_linked_token: record.linkedPurchaseToken,
        p_order: record.orderId,
        p_product: record.productId,
        p_plan: record.planId,
        p_test: record.testPurchase,
        p_period_start: record.periodStart.toISOString(),
        p_period_end: record.periodEnd.toISOString(),
        p_status: record.status,
        p_auto_renew: record.autoRenew,
        p_pending_plan: record.pendingPlanId,
        p_synced_at: record.syncedAt.toISOString(),
      });
      if (error) {
        const message = typeof error.message === "string" ? error.message : "";
        if (message.includes("google_other_workspace")) throw new ApiError("google_other_workspace");
        if (message.includes("billing_active_stripe")) throw new ApiError("billing_active_stripe");
        if (message.includes("billing_active_apple")) throw new ApiError("billing_active_apple");
        if (error.code === "P0002") throw new ApiError("not_found");
      }
      failure("apply_google_purchase", error);
    },
    async googleOwner(purchaseToken) {
      const { data, error } = await admin.rpc("billing_google_owner", { p_token: purchaseToken });
      failure("google_owner", error);
      return z
        .uuid()
        .nullable()
        .parse(data ?? null);
    },
    async googleNotificationSeen(messageId) {
      const { data, error } = await admin.rpc("billing_google_notification_seen", { p_message: messageId });
      failure("google_notification_seen", error);
      return data === true;
    },
    async recordGoogleNotification(messageId, type) {
      const { error } = await admin.rpc("billing_record_google_notification", { p_message: messageId, p_type: type });
      failure("record_google_notification", error);
    },
    async applyInvoice(input) {
      const { error } = await admin.rpc("billing_apply_invoice", {
        p_owner: input.ownerId,
        p_invoice: input.invoiceId,
        p_subscription: input.subscriptionId,
        p_plan: input.planId,
        p_period_start: input.periodStart.toISOString(),
        p_period_end: input.periodEnd.toISOString(),
      });
      failure("apply_invoice", error);
    },
  };
}
