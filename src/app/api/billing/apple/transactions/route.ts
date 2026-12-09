import { accountAdminClient } from "@/server/account/admin";
import { appleTransactionRequestSchema, recordAppleTransaction } from "@/server/billing/apple";
import { supabaseBillingStore } from "@/server/billing/store";
import { getBillingSummary } from "@/server/billing/summary";
import { authorizeWorkspaceBilling, billingContext } from "@/server/billing/workspace";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";

/** Records a plan the iPhone or iPad app bought with Apple's In-App Purchase (docs/apple-billing.md). The app
 * sends StoreKit's signed transaction for the workspace named in `X-Embel-Workspace`, which must be the
 * purchase's appAccountToken. The workspace's owner only, as for Stripe. Answers with the workspace's billing. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { signedTransaction } = await readJson(request, appleTransactionRequestSchema, 24 * 1024);
    const auth = await billingContext(request);
    assertExpectedAccount(request, auth.userId);
    const workspace = await authorizeWorkspaceBilling(auth.client, auth.workspaceId);
    await recordAppleTransaction(supabaseBillingStore(accountAdminClient()), workspace.id, signedTransaction);
    return privateJson({ billing: await getBillingSummary(auth) });
  } catch (error) {
    return errorResponse(error);
  }
}
