import { AccountRequestError, accountRequest } from "@/components/workspace/account-api";
import { stockSearchResultSchema, type StockSearchPhoto, type StockSearchRequest } from "@/domain/custom-styles";
import { withUnsplashUtm } from "@/domain/stock-images";
import type { SourceImage } from "./studio-state";

/**
 * The Stock tab's photos: Unsplash, searched through Embel's own route (`GET /api/stock/unsplash`, which keeps the
 * access key on the server and signs each result). Photos are shown from Unsplash's own addresses with the credit its
 * guidelines require (docs/custom-styles.md).
 */

export const STOCK_CATEGORIES = [
  "All",
  "Interiors",
  "Nature",
  "Landscapes",
  "Objects",
  "Ceramics",
  "Textures",
  "Architecture",
  "Type",
  "Print",
] as const;
export type StockCategory = (typeof STOCK_CATEGORIES)[number];

/** What "All" searches for when the search box is empty: Unsplash search needs words. */
export const STOCK_DEFAULT_QUERY = "aesthetic";

/** The search box wins; otherwise the category, and "All" falls back to a broad search. */
export function stockQuery(search: string, category: StockCategory) {
  const text = search.trim();
  return text || (category === "All" ? STOCK_DEFAULT_QUERY : category.toLowerCase());
}

/** Why a search found nothing to show, in terms the Stock tab can explain. */
export type StockFailure = "signed_out" | "unavailable" | "busy" | "failed";
export class StockSearchError extends Error {
  constructor(readonly reason: StockFailure) {
    super("Stock photos could not be searched.");
  }
}

/** How the screen asks for stock photos. A test can hand the screen its own. */
export type StockSource = (
  request: Pick<StockSearchRequest, "query" | "orientation" | "color">,
  signal: AbortSignal,
) => Promise<SourceImage[]>;

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A search result as the screen shows it, with "Photo by NAME on Unsplash". */
export function fromStockPhoto(photo: StockSearchPhoto): SourceImage {
  return {
    key: `stock:${photo.id}`,
    origin: "stock",
    src: photo.imageUrl,
    thumb: photo.thumbUrl,
    width: photo.width,
    height: photo.height,
    label: photo.alt?.trim() ? sentence(photo.alt.trim()) : `Photo by ${photo.photographerName}`,
    detail: "",
    colour: photo.colour,
    credit: {
      name: photo.photographerName,
      profileUrl: withUnsplashUtm(photo.photographerUrl),
      photoUrl: withUnsplashUtm(photo.photoUrl),
    },
    stock: photo,
  };
}

const STOCK_PER_PAGE = 30;

export const searchUnsplashStock: StockSource = async (request, signal) => {
  const params = new URLSearchParams({
    query: request.query.trim() || STOCK_DEFAULT_QUERY,
    perPage: String(STOCK_PER_PAGE),
  });
  if (request.orientation) params.set("orientation", request.orientation);
  if (request.color) params.set("color", request.color);
  try {
    const result = await accountRequest(`/api/stock/unsplash?${params}`, stockSearchResultSchema, { signal });
    return result.photos.map(fromStockPhoto);
  } catch (error) {
    if (signal.aborted) throw error;
    const status = error instanceof AccountRequestError ? error.status : 0;
    if (status === 401) throw new StockSearchError("signed_out");
    if (status === 429) throw new StockSearchError("busy");
    if (status === 503) throw new StockSearchError("unavailable");
    throw new StockSearchError("failed");
  }
};
