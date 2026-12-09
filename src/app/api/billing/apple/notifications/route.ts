import { accountAdminClient } from "@/server/account/admin";
import { handleAppleNotification } from "@/server/billing/apple";
import { supabaseBillingStore } from "@/server/billing/store";

export const dynamic = "force-dynamic";

/** App Store Server Notifications, version 2 (docs/apple-billing.md). No session or origin check: Apple calls
 * it, and Apple's signature over the payload is the authentication. */
export async function POST(request: Request) {
  return handleAppleNotification(request, () => ({ store: supabaseBillingStore(accountAdminClient()) }));
}
