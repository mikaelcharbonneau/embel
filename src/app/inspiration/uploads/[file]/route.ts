import { readInspirationUpload } from "@/server/admin/inspiration";
import { errorResponse } from "@/server/http/errors";
export const dynamic = "force-dynamic";
/** Serves an Inspiration image an admin uploaded, beside the shipped ones under /inspiration.
 * Like those files it needs no sign-in. The name is the image's content hash, so the
 * answer never changes and browsers and the CDN may keep it. */
export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  try {
    const bytes = await readInspirationUpload((await context.params).file);
    if (!bytes) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return new Response(bytes as Uint8Array<ArrayBuffer>, {
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
