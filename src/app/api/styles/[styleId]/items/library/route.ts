import { addLibraryItemRequestSchema } from "@/domain/custom-style-saving";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { addLibraryItem, getStyleContext } from "@/server/styles";
export const dynamic = "force-dynamic";

/** Copies a Library picture onto the board (`{id, assetVersionId, x, y, w, z}`); answers the style with its board. */
export async function POST(request: Request, context: { params: Promise<{ styleId: string }> }) {
  try {
    assertMutationOrigin(request);
    const ctx = await getStyleContext(request.signal);
    const input = await readJson(request, addLibraryItemRequestSchema);
    return privateJson(await addLibraryItem(ctx, (await context.params).styleId, input), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
