import { INVITATION_TOKEN_PATTERN } from "@/domain/workspace-members";

/**
 * An invitation opened before signing in is kept in this browser so it survives the round trip through sign-in or
 * account creation (docs/workspace-invitations.md). Local storage rather than session storage: a new account's
 * confirmation link opens in a new tab, which has an empty session storage. It is kept at most a day (never past
 * the invitation's own expiry) and is forgotten once it is accepted, turned down or no longer usable.
 *
 * The token is a bearer secret, but no stronger than the link already in this browser's history: an email
 * invitation works only for its address's account, and accepting always takes an explicit click.
 */

const KEY = "embel.invitation.v1";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

type Stored = { token: string; until: number };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function rememberInvitation(token: string, expiresAt?: string, now = Date.now()): void {
  if (!INVITATION_TOKEN_PATTERN.test(token)) return;
  const expiry = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  const until = Math.min(now + MAX_AGE_MS, Number.isNaN(expiry) ? Infinity : expiry);
  try {
    storage()?.setItem(KEY, JSON.stringify({ token, until } satisfies Stored));
  } catch {
    /* Private browsing or a full storage: the person opens the link again after signing in. */
  }
}

export function pendingInvitationToken(now = Date.now()): string | null {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw || raw.length > 512) return null;
    const value = JSON.parse(raw) as Partial<Stored> | null;
    if (
      value &&
      typeof value.token === "string" &&
      INVITATION_TOKEN_PATTERN.test(value.token) &&
      typeof value.until === "number" &&
      value.until > now
    )
      return value.token;
    forgetInvitation();
    return null;
  } catch {
    return null;
  }
}

export function forgetInvitation(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    /* Nothing to forget. */
  }
}

/** Where sign-in lands: a kept invitation first, then a kept prompt (Home), else Projects. */
export function afterSignInPath(hasPrompt: boolean): "/invite" | "/" | "/brands" {
  if (pendingInvitationToken()) return "/invite";
  return hasPrompt ? "/" : "/brands";
}
