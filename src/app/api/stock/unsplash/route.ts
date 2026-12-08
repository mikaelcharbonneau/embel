import { stockSearchParamsSchema } from "@/domain/stock-images";
import { getPersonContext } from "@/server/auth/context";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";
import { searchUnsplash } from "@/server/stock/unsplash";
export const dynamic = "force-dynamic";
/** Unsplash search for the custom style Stock tab: `?query=&page=&perPage=&orientation=&color=` → StockSearchResult. Empty parameters
 * count as absent. Answers 503 integration_unavailable while UNSPLASH_ACCESS_KEY is unset. */
export async function GET(request: Request) {
  try {
    await getPersonContext(request.signal);
    const params = Object.fromEntries(
      [...new URL(request.url).searchParams.entries()].filter(([, value]) => value.trim() !== ""),
    );
    const query = stockSearchParamsSchema.safeParse(params);
    if (!query.success) throw new ApiError("invalid_input");
    return privateJson(await searchUnsplash(query.data, { signal: request.signal }));
  } catch (error) {
    return errorResponse(error);
  }
}
