import { z } from "zod";
import { getAuthenticatedContext } from "@/server/auth/context";
import { updateInspirationReference } from "@/server/admin/inspiration";
import { assertMutationOrigin, readJson } from "@/server/http/request";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
export const dynamic = "force-dynamic";
export async function PATCH(request: Request, context: { params: Promise<{ referenceId: string }> }) {
  try {
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext();
    const id = z.uuid().safeParse((await context.params).referenceId);
    if (!id.success) throw new ApiError("not_found");
    return privateJson(
      await updateInspirationReference(
        auth,
        id.data.toLowerCase(),
        // The body is checked after the admin check, so other accounts only ever see "not found".
        await readJson(request, z.unknown(), 32_768),
      ),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
