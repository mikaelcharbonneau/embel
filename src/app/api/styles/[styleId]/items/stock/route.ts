import { addStockItemRequestSchema } from "@/domain/custom-style-saving";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { addStockItem, getStyleContext } from "@/server/styles";
export const dynamic = "force-dynamic";

/** Adds an Unsplash photo from a Stock search (`{id, x, y, w, z, token}`); answers the style with its board. */
export async function POST(request: Request, context: { params: Promise<{ styleId: string }> }) {
  try {
    assertMutationOrigin(request);
    const ctx = await getStyleContext(request.signal);
    const input = await readJson(request, addStockItemRequestSchema);
    return privateJson(await addStockItem(ctx, (await context.params).styleId, input), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
