import { z } from "zod";

/** The plans on sale (owner decision, November 10, 2026). Monthly only, prices in US dollars.
 * Credits come from the database (fluid_private.plans); prices are charged by Stripe from the
 * prices that scripts/stripe/ensure-products.mjs creates with these lookup keys. A test keeps
 * the script's copy of these numbers equal to this one. */
export const PAID_PLAN_IDS = ["pro", "studio"] as const;
export type PaidPlanId = (typeof PAID_PLAN_IDS)[number];
export type PlanId = "free" | PaidPlanId;

export const PLAN_CATALOG: Record<
  PlanId,
  { name: string; monthlyPriceCents: number; lookupKey: string | null; description: string }
> = {
  free: { name: "Free", monthlyPriceCents: 0, lookupKey: null, description: "Try the full branding journey." },
  pro: {
    name: "Pro",
    monthlyPriceCents: 799,
    lookupKey: "embel_pro_monthly",
    description: "For building a brand from idea to assets.",
  },
  studio: {
    name: "Studio",
    monthlyPriceCents: 2799,
    lookupKey: "embel_studio_monthly",
    description: "For people working on several brands.",
  },
};

/** Monthly credits per plan, for screens that must state them before the workspace's own numbers load
 * (signed out, or while loading). The database (fluid_private.plans) is the source the server uses. */
export const PLAN_MONTHLY_CREDITS: Record<PlanId, number> = { free: 30, pro: 150, studio: 500 };

/** People per workspace on each plan, counting the owner (owner decision, December 1, 2026). The database
 * (fluid_private.plans.max_members) is the source the server uses; this copy is for the same screens. */
export const PLAN_MAX_MEMBERS: Record<PlanId, number> = { free: 1, pro: 3, studio: 10 };

export const paidPlanSchema = z.enum(PAID_PLAN_IDS);

/** The plan a Stripe price lookup key sells, if it is one of ours. */
export function planForLookupKey(lookupKey: string | null | undefined): PaidPlanId | null {
  return PAID_PLAN_IDS.find((plan) => PLAN_CATALOG[plan].lookupKey === lookupKey) ?? null;
}

export function formatMonthlyPrice(cents: number) {
  return cents === 0 ? "$0" : `$${(cents / 100).toFixed(2)}`;
}

export const checkoutRequestSchema = z.strictObject({ plan: paidPlanSchema });
export const portalRequestSchema = z.strictObject({
  plan: paidPlanSchema.optional(),
  /** Opens the portal straight on cancelling the current plan (at the end of the paid period). */
  action: z.literal("cancel").optional(),
});
export const billingRedirectResponseSchema = z.strictObject({ url: z.url({ protocol: /^https$/u }) });

/** The workspace a billing summary is about. Every member reads the same answer; the reader's own role (only the
 * owner changes the plan) is in the browser's session. */
export const billingWorkspaceSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(80),
  memberCount: z.number().int().min(0),
  /** People allowed on the workspace's current plan, counting the owner. */
  maxMembers: z.number().int().min(1),
  /** Whether this workspace receives the Free plan's monthly credits (each person's first workspace only). */
  freeAllowance: z.boolean(),
  /** The credits this workspace receives at the start of each period on its current plan: the plan's
   * allowance, or 0 on Free for a workspace without the Free allowance. */
  monthlyCredits: z.number().int().min(0),
});
export type BillingWorkspace = z.infer<typeof billingWorkspaceSchema>;

/** A workspace's plan, credits and subscription. Never a payment detail. `workspace` and the plans'
 * `maxMembers` come with workspaces (docs/workspaces.md, part 4); a summary without them is read as the
 * person's own single-person workspace, as before. */
export const billingSummarySchema = z.strictObject({
  planId: z.string().min(1).max(40),
  balance: z.number().int(),
  periodEnd: z.string(),
  subscription: z
    .strictObject({
      planId: z.string().min(1).max(40),
      status: z.string().min(1).max(40),
      cancelAtPeriodEnd: z.boolean(),
      currentPeriodEnd: z.string(),
      /** The plan this subscription changes to at its next renewal (a scheduled switch to a
       * smaller plan). Left out when nothing is scheduled. */
      pendingPlanId: z.string().min(1).max(40).optional(),
      /** An Apple subscription's original transaction id and product (docs/apple-billing.md). */
      appleOriginalTransactionId: z.string().min(1).max(40).optional(),
      appleProductId: z.string().min(1).max(200).optional(),
      /** A Google Play subscription's product (docs/google-billing.md). */
      googleProductId: z.string().min(1).max(200).optional(),
    })
    .nullable(),
  /** Which store pays for the plan: Stripe (the website), Apple (the iPhone and iPad app), Google Play (the
   * Android app), or null on Free. */
  store: z.enum(["stripe", "apple", "google"]).nullable().optional(),
  plans: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(40),
        name: z.string().min(1).max(40),
        monthlyCredits: z.number().int(),
        maxMembers: z.number().int().min(1).optional(),
      }),
    )
    .max(10),
  workspace: billingWorkspaceSchema.optional(),
});
export type BillingSummary = z.infer<typeof billingSummarySchema>;
export const billingSummaryResponseSchema = z.strictObject({ billing: billingSummarySchema });

const knownPlan = (id: string): PlanId | null => (Object.hasOwn(PLAN_CATALOG, id) ? (id as PlanId) : null);

/** People allowed on a plan, counting the owner. */
export function planMaxMembers(summary: Pick<BillingSummary, "plans"> | null, plan: PlanId): number {
  return summary?.plans.find((entry) => entry.id === plan)?.maxMembers ?? PLAN_MAX_MEMBERS[plan];
}

/** What a summary says about its workspace, with the single-person defaults for a summary that predates
 * workspaces (one person, and it receives the Free allowance). */
export function summaryWorkspace(summary: BillingSummary): Omit<BillingWorkspace, "id" | "name"> & {
  id: string | null;
  name: string | null;
} {
  if (summary.workspace) return summary.workspace;
  const plan = knownPlan(summary.planId) ?? "free";
  return {
    id: null,
    name: null,
    memberCount: 1,
    maxMembers: planMaxMembers(summary, plan),
    freeAllowance: true,
    monthlyCredits: summary.plans.find((entry) => entry.id === plan)?.monthlyCredits ?? PLAN_MONTHLY_CREDITS[plan],
  };
}
