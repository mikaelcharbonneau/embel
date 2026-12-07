import { brandConversation } from "@/server/app/conversation";
import { getAuthenticatedContext } from "@/server/auth/context";
import { errorResponse, privateJson } from "@/server/http/errors";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };

/** A brand's conversation for the iPhone app: the person's messages, Embel's replies and the open turn. */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const { projectId } = await context.params;
    const auth = await getAuthenticatedContext({ projectId });
    return privateJson({ conversation: await brandConversation(auth, projectId) });
  } catch (error) {
    return errorResponse(error);
  }
}
