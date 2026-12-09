import { retryBrandTurn, retrySchema } from "@/server/app/conversation";
import { getAuthenticatedContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };

/** Try again: asks Embel again for the open turn, for the iPhone, iPad and Android apps. Starts no AI work itself. */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    const { projectId } = await context.params;
    const auth = await getAuthenticatedContext({ projectId });
    assertExpectedAccount(request, auth.userId);
    const input = await readJson(request, retrySchema, 1_024);
    return privateJson({ conversation: await retryBrandTurn(auth, projectId, input) });
  } catch (error) {
    return errorResponse(error);
  }
}
