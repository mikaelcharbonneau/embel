import { answerBrandTurn, answerSchema } from "@/server/app/conversation";
import { getAuthenticatedContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };

/**
 * Saves the answer the person chose among Embel's options, for the iPhone app, exactly as the website's
 * Send saves it, and opens the next step. It starts no AI work: the app then asks for the next step
 * through `POST /api/projects/{id}/generations`.
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    const { projectId } = await context.params;
    const auth = await getAuthenticatedContext({ projectId });
    assertExpectedAccount(request, auth.userId);
    const input = await readJson(request, answerSchema, 16_000);
    return privateJson({ conversation: await answerBrandTurn(auth, projectId, input) });
  } catch (error) {
    return errorResponse(error);
  }
}
