import { checkoutRequestSchema } from "@/domain/billing";
import { billingDependencies } from "@/server/billing/dependencies";
import { startCheckout } from "@/server/billing/sessions";
import { authorizeWorkspaceBilling, billingContext } from "@/server/billing/workspace";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { assertNotBot } from "@/server/http/bot-protection";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";

/** Starts Stripe Checkout for a paid plan of the workspace the request acts in. Its owner only: a member is
 * refused with 403 `workspace_owner_required`. The person and the workspace always come from the verified
 * session; the body only names the plan. Answers with the Checkout page to open. */
export async function POST(request: Request) {
  try {
    await assertNotBot();
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { plan } = await readJson(request, checkoutRequestSchema, 1024);
    const auth = await billingContext(request);
    assertExpectedAccount(request, auth.userId);
    const workspace = await authorizeWorkspaceBilling(auth.client, auth.workspaceId);
    return privateJson({ url: await startCheckout(billingDependencies(), workspace, plan) });
  } catch (error) {
    return errorResponse(error);
  }
}
