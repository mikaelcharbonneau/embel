import "server-only";
import { ApiError } from "../http/errors";

const BEARER = /^bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i;
const MAX_TOKEN_LENGTH = 16_384;

/**
 * The iPhone app signs in with Supabase Auth itself and sends the person's access token on every request
 * as `Authorization: Bearer <token>`; the website keeps its session in HttpOnly cookies instead.
 *
 * Returns the token, or `null` for a request with no Bearer header (the website). A Bearer header that is
 * not a well-formed token is refused rather than ignored, so such a request can never fall back to the
 * browser's cookies. Other schemes (`Basic`, for example) are not ours and are ignored.
 *
 * A token is only a claim: `getVerifiedAccountContext` still checks it with the Auth server, and every
 * database read and write runs under that person's row security.
 */
export function appAccessToken(requestHeaders: Headers): string | null {
  const value = requestHeaders.get("authorization")?.trim();
  if (!value || !/^bearer(?: |$)/i.test(value)) return null;
  const token = BEARER.exec(value)?.[1];
  if (!token || token.length > MAX_TOKEN_LENGTH) throw new ApiError("unauthenticated");
  return token;
}

/** The token's `sub` claim (the account it names), or `null` when it can't be read. Only a claim: the route
 * still verifies the token with the Auth server before it acts. */
export function accessTokenSubject(token: string): string | null {
  try {
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"));
    const sub = (payload as { sub?: unknown } | null)?.sub;
    return typeof sub === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)
      ? sub.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

/** The token's `exp` claim in seconds, or `null` when it can't be read. Used only to describe the session
 * to the Supabase client; the Auth server decides whether the token is valid. */
export function accessTokenExpiry(token: string): number | null {
  try {
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8"));
    const exp = (payload as { exp?: unknown } | null)?.exp;
    return typeof exp === "number" && Number.isSafeInteger(exp) && exp > 0 ? exp : null;
  } catch {
    return null;
  }
}
