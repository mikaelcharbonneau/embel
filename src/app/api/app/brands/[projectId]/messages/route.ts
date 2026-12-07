import { sendBrandMessage, messageSchema } from "@/server/app/conversation";
import { getAuthenticatedContext } from "@/server/auth/context";
import { assertExpectedAccount } from "@/server/http/account-fence";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };

/** Saves a typed reply or question as the conversation's next turn, for the iPhone app. Starts no AI work. */
export async function POST(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    const { projectId } = await context.params;
    const auth = await getAuthenticatedContext({ projectId });
    assertExpectedAccount(request, auth.userId);
    const input = await readJson(request, messageSchema, 64_000);
    return privateJson({ conversation: await sendBrandMessage(auth, projectId, input) });
  } catch (error) {
    return errorResponse(error);
  }
}
