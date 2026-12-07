import { advanceBrandTurn, advanceSchema } from "@/server/app/conversation";
import { getAuthenticatedContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };

/** Applies Embel's accepted answer or redirect to the open turn, for the iPhone app. Starts no AI work. */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    const { projectId } = await context.params;
    const auth = await getAuthenticatedContext({ projectId });
    assertExpectedAccount(request, auth.userId);
    const input = await readJson(request, advanceSchema, 64_000);
    return privateJson({ conversation: await advanceBrandTurn(auth, projectId, input) });
  } catch (error) {
    return errorResponse(error);
  }
}
