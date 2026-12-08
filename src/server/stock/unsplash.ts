import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  stockPhotoSchema,
  stockSearchPhotoSchema,
  stockSearchRequestSchema,
  type StockPhoto,
  type StockSearchPhoto,
  type StockSearchRequest,
  type StockSearchResult,
} from "@/domain/custom-styles";
import {
  STOCK_TOKEN_MAX_LENGTH,
  isGenuineUnsplashPhoto,
  isHttpsUrlOn,
  isUnsplashDownloadLocation,
  withUnsplashUtm,
} from "@/domain/stock-images";
import { ApiError, logServerError, logServerEvent } from "../http/errors";

/**
 * Unsplash photo search for the custom style Stock tab (docs/environment-variables.md: UNSPLASH_ACCESS_KEY).
 * The key never leaves the server. Each photo carries a signed token of what a board needs, so adding a photo
 * needs no second Unsplash request (a demo key allows 50 an hour).
 */

type Env = Record<string, string | undefined>;

const API_ORIGIN = "https://api.unsplash.com";
const SEARCH_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 5_000;
const MAX_REPLY_CHARS = 2_000_000;
/** Unsplash serves at most this many pages of one search to us; deeper pages are refused by the request schema. */
const MAX_PAGES = 100;
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const LOW_REMAINING = 10;
const TOKEN_CONTEXT = "embel-unsplash-selection-v1:";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function accessKey(env: Env): string | null {
  const key = env.UNSPLASH_ACCESS_KEY?.trim();
  return key ? key : null;
}

function unsplashHeaders(key: string): Record<string, string> {
  return { Authorization: `Client-ID ${key}`, "Accept-Version": "v1", Accept: "application/json" };
}

function deadline(signal: AbortSignal | undefined, ms: number): AbortSignal {
  return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
}

/** Rate limited: 429, or 403 with no requests left this hour. */
function isRateLimited(response: Response): boolean {
  return response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0");
}

function cleanText(value: string | null | undefined, max: number): string {
  return (value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, max)
    .trim();
}

const rawPhotoSchema = z.object({
  id: z.string().regex(ID),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  color: z.string().nullish(),
  alt_description: z.string().nullish(),
  description: z.string().nullish(),
  urls: z.object({ regular: z.string(), small: z.string() }),
  links: z.object({ html: z.string(), download_location: z.string() }),
  user: z.object({
    name: z.string().nullish(),
    username: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
    links: z.object({ html: z.string() }),
  }),
});

const searchReplySchema = z.object({
  total: z.number().int().min(0),
  total_pages: z.number().int().min(0),
  results: z.array(z.unknown()).max(100),
});

// ---- Selection tokens -------------------------------------------------------------------------------------------

const tokenPayloadSchema = z.strictObject({
  v: z.literal(1),
  iat: z.number().int().nonnegative(),
  photo: stockPhotoSchema,
});
const TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;

function signature(payload: string, key: string): Buffer {
  const signingKey = createHash("sha256")
    .update(TOKEN_CONTEXT + key)
    .digest();
  return createHmac("sha256", signingKey).update(payload).digest();
}

function issueToken(photo: StockPhoto, key: string, now: number): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, iat: now, photo }), "utf8").toString("base64url");
  return `${payload}.${signature(payload, key).toString("base64url")}`;
}

/**
 * The photo a search result's token carries. Refuses (invalid_input) anything this server did not sign with its
 * current key, anything changed, and anything older than 24 hours.
 */
export function verifyStockSelection(token: unknown, options: { env?: Env; now?: number } = {}): StockPhoto {
  const key = accessKey(options.env ?? process.env);
  if (!key) throw new ApiError("integration_unavailable");
  if (typeof token !== "string" || token.length > STOCK_TOKEN_MAX_LENGTH || !TOKEN_SHAPE.test(token))
    throw new ApiError("invalid_input");
  const [payload, sent] = token.split(".") as [string, string];
  // Compared as text: the last base64url character carries two unused bits, so comparing decoded bytes would also
  // accept a signature that differs from the issued one in that character.
  const given = Buffer.from(sent, "utf8");
  const expected = Buffer.from(signature(payload, key).toString("base64url"), "utf8");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new ApiError("invalid_input");
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new ApiError("invalid_input");
  }
  const parsed = tokenPayloadSchema.safeParse(decoded);
  if (!parsed.success) throw new ApiError("invalid_input");
  const now = options.now ?? Date.now();
  if (parsed.data.iat > now + CLOCK_SKEW_MS || now - parsed.data.iat > TOKEN_TTL_MS)
    throw new ApiError("invalid_input");
  if (!isGenuineUnsplashPhoto(parsed.data.photo)) throw new ApiError("invalid_input");
  return parsed.data.photo;
}

// ---- Search -----------------------------------------------------------------------------------------------------

function toStockPhoto(value: unknown, key: string, now: number): StockSearchPhoto | null {
  const raw = rawPhotoSchema.safeParse(value);
  if (!raw.success) return null;
  const photo = raw.data;
  const images = [photo.urls.regular, photo.urls.small];
  if (!images.every((url) => isHttpsUrlOn(url, ["images.unsplash.com"]))) return null;
  if (!isHttpsUrlOn(photo.links.html, ["unsplash.com"]) || !isHttpsUrlOn(photo.user.links.html, ["unsplash.com"]))
    return null;
  if (!isUnsplashDownloadLocation(photo.links.download_location, photo.id)) return null;

  const alt = cleanText(photo.alt_description || photo.description, 200);
  const stock = stockPhotoSchema.safeParse({
    provider: "unsplash",
    id: photo.id,
    imageUrl: photo.urls.regular,
    thumbUrl: photo.urls.small,
    width: photo.width,
    height: photo.height,
    colour: photo.color && /^#[0-9a-f]{6}$/iu.test(photo.color) ? photo.color.toLowerCase() : null,
    alt: alt || null,
    photographerName: cleanText(photo.user.name, 120) || photo.user.username,
    photographerUrl: withUnsplashUtm(photo.user.links.html),
    photoUrl: withUnsplashUtm(photo.links.html),
    downloadLocation: photo.links.download_location,
  } satisfies StockPhoto);
  if (!stock.success || !isGenuineUnsplashPhoto(stock.data)) return null;
  const token = issueToken(stock.data, key, now);
  // A photo whose token would be oversized (unusually long URLs) is left out rather than cut.
  if (token.length > STOCK_TOKEN_MAX_LENGTH) return null;
  const result = stockSearchPhotoSchema.safeParse({ ...stock.data, token });
  return result.success ? result.data : null;
}

/** One page of Unsplash results, safe-for-work only (content_filter=high), with signed selection tokens. */
export async function searchUnsplash(
  request: StockSearchRequest,
  options: { signal?: AbortSignal; env?: Env; fetch?: typeof fetch } = {},
): Promise<StockSearchResult> {
  const key = accessKey(options.env ?? process.env);
  if (!key) throw new ApiError("integration_unavailable");
  const input = stockSearchRequestSchema.safeParse(request);
  if (!input.success) throw new ApiError("invalid_input");
  const { query: text, page, perPage, orientation, color } = input.data;

  const url = new URL("/search/photos", API_ORIGIN);
  url.searchParams.set("query", text);
  url.searchParams.set("page", String(page));
  url.searchParams.set("per_page", String(perPage));
  url.searchParams.set("content_filter", "high");
  if (orientation) url.searchParams.set("orientation", orientation);
  if (color) url.searchParams.set("color", color);

  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      headers: unsplashHeaders(key),
      cache: "no-store",
      redirect: "error",
      signal: deadline(options.signal, SEARCH_TIMEOUT_MS),
    });
  } catch (error) {
    if (!options.signal?.aborted) logServerError("unsplash_search_failed", error);
    throw new ApiError("integration_unavailable");
  }

  const remaining = response.headers.get("x-ratelimit-remaining");
  if (isRateLimited(response)) {
    await response.body?.cancel().catch(() => undefined);
    logServerEvent("unsplash_rate_limited", { status: String(response.status), remaining: remaining ?? undefined });
    throw new ApiError("stock_rate_limited");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    logServerEvent("unsplash_search_failed", { status: String(response.status) });
    throw new ApiError("integration_unavailable");
  }
  if (remaining !== null && /^\d+$/u.test(remaining) && Number(remaining) < LOW_REMAINING) {
    const limit = response.headers.get("x-ratelimit-limit");
    console.warn(
      JSON.stringify({
        event: "unsplash_rate_limit_low",
        remaining,
        limit: limit && /^\d+$/u.test(limit) ? limit : undefined,
      }),
    );
  }

  let reply: z.infer<typeof searchReplySchema>;
  try {
    const body = await response.text();
    if (body.length > MAX_REPLY_CHARS) throw new Error("Oversized reply");
    reply = searchReplySchema.parse(JSON.parse(body));
  } catch (error) {
    if (!options.signal?.aborted) logServerError("unsplash_search_unreadable", error);
    throw new ApiError("integration_unavailable");
  }

  const now = Date.now();
  const photos = reply.results
    .map((item) => toStockPhoto(item, key, now))
    .filter((photo): photo is StockSearchPhoto => photo !== null);
  return { photos, page, totalPages: Math.min(reply.total_pages, MAX_PAGES) };
}

// ---- Download tracking ------------------------------------------------------------------------------------------

/**
 * Tells Unsplash a photo was used (their guideline for adding a photo to a board). Requests only the photo's
 * own api.unsplash.com download location for its photo. Never throws: a failure is logged and the board keeps the
 * photo.
 */
export async function trackUnsplashDownload(
  photo: StockPhoto,
  options: { signal?: AbortSignal; env?: Env; fetch?: typeof fetch } = {},
): Promise<void> {
  try {
    const key = accessKey(options.env ?? process.env);
    if (!key) {
      logServerEvent("unsplash_download_untracked", { reason: "no_key" });
      return;
    }
    if (
      typeof photo?.id !== "string" ||
      !ID.test(photo.id) ||
      typeof photo.downloadLocation !== "string" ||
      !isUnsplashDownloadLocation(photo.downloadLocation, photo.id)
    ) {
      logServerEvent("unsplash_download_untracked", { reason: "unexpected_location" });
      return;
    }
    const response = await (options.fetch ?? fetch)(photo.downloadLocation, {
      headers: unsplashHeaders(key),
      cache: "no-store",
      redirect: "error",
      signal: deadline(options.signal, DOWNLOAD_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) logServerEvent("unsplash_download_failed", { status: String(response.status) });
  } catch (error) {
    logServerError("unsplash_download_failed", error);
  }
}
