import { accountAdminClient } from "@/server/account/admin";
import { googlePlayApi, handleGoogleNotification } from "@/server/billing/google";
import { supabaseBillingStore } from "@/server/billing/store";

export const dynamic = "force-dynamic";

/** Google Play's real-time developer notifications, pushed by Pub/Sub (docs/google-billing.md). No session or
 * origin check: Pub/Sub calls it, and its signed push token is the authentication. */
export async function POST(request: Request) {
  return handleGoogleNotification(request, () => ({
    store: supabaseBillingStore(accountAdminClient()),
    api: googlePlayApi(),
  }));
}
