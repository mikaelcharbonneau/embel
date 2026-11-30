import { INSPIRATION_UPLOAD_MAX_BYTES, INSPIRATION_UPLOAD_TYPES } from "@/domain/inspiration-admin";
import { getAuthenticatedContext } from "@/server/auth/context";
import { requireAdmin } from "@/server/admin/access";
import { uploadInspirationImage } from "@/server/admin/inspiration";
import { assertMutationOrigin, readBoundedBytes } from "@/server/http/request";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
export const dynamic = "force-dynamic";
/** One picture per request, sent as the request body. `?section=logos` sizes it for the logo library. */
export async function POST(request: Request) {
  try {
    assertMutationOrigin(request);
    const auth = await getAuthenticatedContext();
    // Refuse before reading megabytes from an account that may not upload.
    await requireAdmin(auth);
    const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (!(INSPIRATION_UPLOAD_TYPES as readonly string[]).includes(type ?? "")) throw new ApiError("invalid_input");
    const section = new URL(request.url).searchParams.get("section") === "logos" ? "logos" : "brands";
    const bytes = await readBoundedBytes(request, INSPIRATION_UPLOAD_MAX_BYTES);
    return privateJson(await uploadInspirationImage(auth, bytes, section), 201);
  } catch (error) {
    return errorResponse(error);
  }
}
