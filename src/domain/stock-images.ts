import { z } from "zod";
import {
  stockColourSchema,
  stockOrientationSchema,
  stockSearchRequestSchema,
  type StockPhoto,
  type StockSearchRequest,
} from "./custom-styles";

/**
 * Unsplash stock photos for the "Create a custom style" moodboard's Stock tab. The shapes the browser sees live in
 * custom-styles.ts (StockPhoto, StockSearchPhoto, StockSearchRequest, StockSearchResult); this file holds the rules
 * Unsplash's API guidelines (https://help.unsplash.com/api-guidelines/unsplash-api-guidelines) add on top: images are
 * hotlinked from Unsplash's own addresses (never rehosted, `ixid` kept), every photo credits its photographer and
 * Unsplash with links carrying the UTM parameters below, and adding a photo to a board triggers its download
 * location. Browser-safe: no server imports.
 */

export const UNSPLASH_UTM = "utm_source=embel&utm_medium=referral";
/** The "Unsplash" link of the credit line "Photo by NAME on Unsplash". */
export const UNSPLASH_HOME_URL = `https://unsplash.com/?${UNSPLASH_UTM}`;

/** A signed search result token stays under this size, so the save route can bound it. */
export const STOCK_TOKEN_MAX_LENGTH = 2_048;

/** Adds Unsplash's required referral parameters to an unsplash.com link, keeping any it already has. */
export function withUnsplashUtm(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set("utm_source", "embel");
  parsed.searchParams.set("utm_medium", "referral");
  return parsed.toString();
}

/** An absolute https URL on exactly one of the given hosts, with no credentials or port. */
export function isHttpsUrlOn(value: string, hosts: readonly string[]): boolean {
  if (value.length > 1_000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && hosts.includes(url.hostname) && !url.port && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Whether a download location is exactly Unsplash's tracking endpoint for this photo. */
export function isUnsplashDownloadLocation(value: string, photoId: string): boolean {
  return isHttpsUrlOn(value, ["api.unsplash.com"]) && new URL(value).pathname === `/photos/${photoId}/download`;
}

/** A stock photo whose every address is Unsplash's own: what the server signs, stores and shows. */
export function isGenuineUnsplashPhoto(photo: StockPhoto): boolean {
  return (
    photo.provider === "unsplash" &&
    isHttpsUrlOn(photo.imageUrl, ["images.unsplash.com"]) &&
    isHttpsUrlOn(photo.thumbUrl, ["images.unsplash.com"]) &&
    isHttpsUrlOn(photo.photographerUrl, ["unsplash.com"]) &&
    isHttpsUrlOn(photo.photoUrl, ["unsplash.com"]) &&
    isUnsplashDownloadLocation(photo.downloadLocation, photo.id)
  );
}

const CONTROL = /[\u0000-\u001f\u007f]/u;

/**
 * The search route's URL parameters (`?query=&page=&perPage=&orientation=&color=`), parsed into a StockSearchRequest.
 * Numbers arrive as strings and empty parameters count as absent.
 */
export const stockSearchParamsSchema = z
  .strictObject({
    query: z.string().refine((value) => !CONTROL.test(value), "Unsupported control character"),
    page: z.coerce.number().optional(),
    perPage: z.coerce.number().optional(),
    orientation: stockOrientationSchema.optional(),
    color: stockColourSchema.optional(),
  })
  .transform((value, ctx): StockSearchRequest => {
    const request = stockSearchRequestSchema.safeParse(value);
    if (request.success) return request.data;
    ctx.addIssue({ code: "custom", message: "Invalid stock search" });
    return z.NEVER;
  });
