import { replyFeedbackInputSchema } from "@/domain/reply-feedback";
import { getAuthenticatedContext } from "@/server/auth/context";
import { replyFeedback, setReplyFeedback } from "@/server/data/reply-feedback";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ projectId: string }> };

/** This person's thumbs up or down on the brand's replies (website and apps). */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const { projectId } = await context.params;
    const auth = await getAuthenticatedContext({ projectId });
    const ratings = await replyFeedback(auth, projectId);
    return privateJson({ ratings: [...ratings].map(([turnId, rating]) => ({ turnId, rating })) });
  } catch (error) {
    return errorResponse(error);
  }
}

/** Rates one of Embel's replies, or clears the rating (rating null). Starts no AI work. */
export async function PUT(request: Request, context: RouteContext) {
  try {
    assertMutationOrigin(request);
    const { projectId } = await context.params;
    const auth = await getAuthenticatedContext({ projectId });
    const input = await readJson(request, replyFeedbackInputSchema, 1_024);
    const rating = await setReplyFeedback(auth, projectId, input.turnId, input.rating);
    return privateJson({ turnId: input.turnId, rating });
  } catch (error) {
    return errorResponse(error);
  }
}
