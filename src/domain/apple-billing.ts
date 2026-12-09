import type { PaidPlanId } from "./billing";

/** The iPhone and iPad app's In-App Purchase products, one monthly subscription per paid plan, in the App
 * Store Connect subscription group "Embel plans" (owner decision, December 8, 2026: the same prices as the
 * website). The app looks for these exact ids. */
export const APPLE_PRODUCT_IDS: Record<PaidPlanId, string> = {
  pro: "com.embel.ios.pro.monthly",
  studio: "com.embel.ios.studio.monthly",
};

/** The plan an App Store product sells, if it is one of ours. */
export function planForAppleProduct(productId: string | null | undefined): PaidPlanId | null {
  if (!productId) return null;
  for (const [plan, id] of Object.entries(APPLE_PRODUCT_IDS) as [PaidPlanId, string][]) {
    if (id === productId) return plan;
  }
  return null;
}
