import { accountAdminClient } from "@/server/account/admin";
import { googlePlayApi, googlePurchaseRequestSchema, recordGooglePurchase } from "@/server/billing/google";
import { supabaseBillingStore } from "@/server/billing/store";
import { getBillingSummary } from "@/server/billing/summary";
import { authorizeWorkspaceBilling, billingContext } from "@/server/billing/workspace";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";

/** Records a plan the Android app bought with Google Play Billing (docs/google-billing.md). The app sends the
 * purchase's product and token for the workspace named in `X-Embel-Workspace`, which must be the purchase's
 * obfuscated account id; the server reads the purchase from Google. The workspace's owner only, as for Stripe.
 * Answers with the workspace's billing; the app acknowledges the purchase only after that. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { productId, purchaseToken } = await readJson(request, googlePurchaseRequestSchema, 8 * 1024);
    const auth = await billingContext(request);
    assertExpectedAccount(request, auth.userId);
    const workspace = await authorizeWorkspaceBilling(auth.client, auth.workspaceId);
    await recordGooglePurchase(
      supabaseBillingStore(accountAdminClient()),
      googlePlayApi(),
      workspace.id,
      productId,
      purchaseToken,
    );
    return privateJson({ billing: await getBillingSummary(auth) });
  } catch (error) {
    return errorResponse(error);
  }
}
