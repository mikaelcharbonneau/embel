import type { PaidPlanId } from "./billing";

/** The Android app's package name on Google Play. */
export const GOOGLE_PLAY_PACKAGE_NAME = "com.embel.android";

/** The Android app's Google Play subscriptions, one per paid plan, each with the base plan "monthly" (owner
 * decision, December 8, 2026: the same prices as the website). The app looks for these exact ids. */
export const GOOGLE_PRODUCT_IDS: Record<PaidPlanId, string> = {
  pro: "embel_pro",
  studio: "embel_studio",
};
export const GOOGLE_BASE_PLAN_ID = "monthly";

/** The plan a Google Play subscription sells, if it is one of ours. */
export function planForGoogleProduct(productId: string | null | undefined): PaidPlanId | null {
  if (!productId) return null;
  for (const [plan, id] of Object.entries(GOOGLE_PRODUCT_IDS) as [PaidPlanId, string][]) {
    if (id === productId) return plan;
  }
  return null;
}
