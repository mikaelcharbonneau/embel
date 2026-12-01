import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { PaidPlanId } from "@/domain/billing";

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
  applyInvoice(input: {
    ownerId: string;
    invoiceId: string;
    subscriptionId: string;
    planId: PaidPlanId;
    periodStart: Date;
    periodEnd: Date;
  }): Promise<void>;
  /** The Stripe customers of the workspaces a person owns, with each workspace's member count. */
  ownedCustomers(personId: string): Promise<OwnedCustomer[]>;
}

export type OwnedCustomer = { workspaceId: string; customerId: string; memberCount: number };
const ownedCustomersSchema = z.array(
  z.object({ workspaceId: z.uuid(), customerId: z.string().min(1), memberCount: z.number().int().min(0) }),
);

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
});
export type BillingOwnerState = {
  customerId: string | null;
  subscription: z.infer<typeof ownerStateSchema>["subscription"];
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
      return { customerId: parsed.customerId ?? null, subscription: parsed.subscription ?? null };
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
    async ownedCustomers(personId) {
      const { data, error } = await admin.rpc("billing_owned_customers", { p_person: personId });
      failure("owned_customers", error);
      return ownedCustomersSchema.parse(data ?? []);
    },
  };
}
