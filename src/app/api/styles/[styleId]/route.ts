import { saveStyleChangesRequestSchema } from "@/domain/custom-style-saving";
import { errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { deleteStyle, getStyleContext, getStyleDetail, saveStyleChanges } from "@/server/styles";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ styleId: string }> };

/** One style with its board (CustomStyleDetail), for a member of its workspace. */
export async function GET(request: Request, context: Context) {
  try {
    const ctx = await getStyleContext(request.signal);
    return privateJson(await getStyleDetail(ctx, (await context.params).styleId));
  } catch (error) {
    return errorResponse(error);
  }
}

/** One autosave (SaveStyleChangesRequest); answers the saved style with its new revision. */
export async function PATCH(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const ctx = await getStyleContext(request.signal);
    const input = await readJson(request, saveStyleChangesRequestSchema, 131_072);
    return privateJson(await saveStyleChanges(ctx, (await context.params).styleId, input));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    assertMutationOrigin(request);
    const ctx = await getStyleContext(request.signal);
    await deleteStyle(ctx, (await context.params).styleId);
    return privateJson({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}
