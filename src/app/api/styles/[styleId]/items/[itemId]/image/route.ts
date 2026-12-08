import { errorResponse } from "@/server/http/errors";
import { getStyleContext, readStyleImage } from "@/server/styles";
export const dynamic = "force-dynamic";

/** A stored board picture (Library copy or upload), for members of the style's workspace only. */
export async function GET(request: Request, context: { params: Promise<{ styleId: string; itemId: string }> }) {
  try {
    const ctx = await getStyleContext(request.signal);
    const { styleId, itemId } = await context.params;
    const bytes = await readStyleImage(ctx, styleId, itemId);
    return new Response(bytes, {
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        Vary: "Cookie",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
