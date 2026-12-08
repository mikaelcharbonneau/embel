import {
  STYLE_UPLOAD_MAX_BYTES,
  STYLE_UPLOAD_NAME_HEADER,
  STYLE_UPLOAD_TYPES,
  addUploadItemParamsSchema,
} from "@/domain/custom-style-saving";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { assertMutationOrigin, readBoundedBytes } from "@/server/http/request";
import { addUploadItem, getStyleContext } from "@/server/styles";
export const dynamic = "force-dynamic";

/** Adds an uploaded picture: the raw image as the body, `?id=&x=&y=&w=&z=`, the URI-encoded file name in
 * `X-Embel-File-Name`. Answers the style with its board. */
export async function POST(request: Request, context: { params: Promise<{ styleId: string }> }) {
  try {
    assertMutationOrigin(request);
    const ctx = await getStyleContext(request.signal);
    const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!(STYLE_UPLOAD_TYPES as readonly string[]).includes(type ?? "")) throw new ApiError("invalid_input");
    const params = addUploadItemParamsSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!params.success) throw new ApiError("invalid_input");
    let name = "Picture";
    const encoded = request.headers.get(STYLE_UPLOAD_NAME_HEADER);
    if (encoded) {
      if (encoded.length > 1_000) throw new ApiError("invalid_input");
      try {
        name = decodeURIComponent(encoded);
      } catch {
        throw new ApiError("invalid_input");
      }
    }
    const bytes = await readBoundedBytes(request, STYLE_UPLOAD_MAX_BYTES);
    return privateJson(await addUploadItem(ctx, (await context.params).styleId, params.data, name, bytes), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
