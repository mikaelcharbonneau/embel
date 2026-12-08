import { duplicateStyleRequestSchema } from "@/domain/custom-style-saving";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { duplicateStyle, getStyleContext } from "@/server/styles";
export const dynamic = "force-dynamic";

/** Copies the style and its board as a new draft with the id the browser made (`{id}`). */
export async function POST(request: Request, context: { params: Promise<{ styleId: string }> }) {
  try {
    assertMutationOrigin(request);
    const ctx = await getStyleContext(request.signal);
    const { id } = await readJson(request, duplicateStyleRequestSchema);
    return privateJson(await duplicateStyle(ctx, (await context.params).styleId, id), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
