import "server-only";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { getSupabaseConfiguration, shouldUseSecureSessionCookies } from "../config";
import { ApiError } from "../http/errors";
import { accessTokenExpiry, appAccessToken } from "./app-token";

function boundedFetch(requestSignal: AbortSignal | undefined): typeof fetch {
  return (input, init) =>
    fetch(input, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([
        ...(requestSignal ? [requestSignal] : []),
        ...(init?.signal ? [init.signal] : []),
        AbortSignal.timeout(10_000),
      ]),
    });
}

/**
 * A client for a request from the iPhone app: it acts with the access token the app sent and never reads
 * or writes cookies. The token is held in a per-request memory store shaped like a session, so callers that
 * read `auth.getSession()` (private file access) get the same token, and nothing refreshes or keeps it.
 */
function createAppTokenClient(token: string, requestSignal: AbortSignal | undefined): SupabaseClient {
  const configuration = getSupabaseConfiguration();
  const expiresAt = accessTokenExpiry(token);
  if (expiresAt === null) throw new ApiError("unauthenticated");
  const storageKey = "embel-app-request";
  const memory = new Map<string, string>([
    [
      storageKey,
      JSON.stringify({
        access_token: token,
        token_type: "bearer",
        // The app keeps its refresh token; the server never needs it.
        refresh_token: "",
        expires_at: expiresAt,
        expires_in: Math.max(0, expiresAt - Math.floor(Date.now() / 1000)),
        user: null,
      }),
    ],
  ]);
  return createSupabaseClient(configuration.url, configuration.publishableKey, {
    auth: {
      storageKey,
      storage: {
        isServer: true,
        getItem: (key) => memory.get(key) ?? null,
        setItem: (key, value) => void memory.set(key, value),
        removeItem: (key) => void memory.delete(key),
      },
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: { headers: { Authorization: `Bearer ${token}` }, fetch: boundedFetch(requestSignal) },
  });
}

/** Route handlers only: a fresh client and writable cookie jar for every request. */
async function createClient(requestSignal: AbortSignal | undefined, staged: boolean) {
  const configuration = getSupabaseConfiguration();
  const cookieStore = await cookies();
  const pending = new Map<string, { name: string; value: string; options: CookieOptions }>();
  const client = createServerClient(configuration.url, configuration.publishableKey, {
    // The browser uses same-origin APIs, never a client-side Supabase session reader.
    cookieOptions: { httpOnly: true, secure: shouldUseSecureSessionCookies(), sameSite: "lax", path: "/" },
    // Pinned SDK support: each email link selects its own HttpOnly PKCE verifier.
    auth: { experimental: { appendPkceFlowIdToRedirects: true } },
    global: { fetch: boundedFetch(requestSignal) },
    cookies: {
      getAll: () => {
        const values = new Map(cookieStore.getAll().map((cookie) => [cookie.name, cookie]));
        for (const cookie of pending.values()) {
          if (cookie.options.maxAge === 0) values.delete(cookie.name);
          else values.set(cookie.name, { name: cookie.name, value: cookie.value });
        }
        return [...values.values()];
      },
      setAll: (values) => {
        for (const cookie of values) {
          if (staged) pending.set(cookie.name, cookie);
          else cookieStore.set(cookie.name, cookie.value, cookie.options);
        }
      },
    },
  });
  return {
    client,
    commitCookies: () => {
      for (const { name, value, options } of pending.values()) cookieStore.set(name, value, options);
      pending.clear();
    },
  };
}

/** Route handlers only: the person's own client. A request from the iPhone app acts with its Bearer token
 * (see `app-token.ts`); every other request acts with the browser's session cookies. */
export async function createRouteAuthClient(requestSignal?: AbortSignal): Promise<SupabaseClient> {
  const token = appAccessToken(await headers());
  if (token) return createAppTokenClient(token, requestSignal);
  return (await createClient(requestSignal, false)).client;
}

/** Validate new authentication results before permitting any session cookie writes. */
export async function createAuthTransitionClient(requestSignal?: AbortSignal) {
  return createClient(requestSignal, true);
}
