import { portalRequestSchema } from "@/domain/billing";
import { billingDependencies } from "@/server/billing/dependencies";
import { startPortal } from "@/server/billing/sessions";
import { authorizeWorkspaceBilling, billingContext } from "@/server/billing/workspace";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";

/** Opens the Stripe customer portal for the subscription of the workspace the request acts in (its owner only;
 * a member is refused with 403 `workspace_owner_required`): cancel, switch plan, payment method and invoices.
 * With `plan`, it opens on that plan change. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    if (new URL(request.url).search) throw new ApiError("invalid_input");
    const { plan, action } = await readJson(request, portalRequestSchema, 1024);
    if (plan && action) throw new ApiError("invalid_input");
    const auth = await billingContext(request);
    assertExpectedAccount(request, auth.userId);
    const workspace = await authorizeWorkspaceBilling(auth.client, auth.workspaceId);
    return privateJson({ url: await startPortal(billingDependencies(), workspace.id, plan, action === "cancel") });
  } catch (error) {
    return errorResponse(error);
  }
}
