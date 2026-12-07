import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  createClient: vi.fn(),
  cookies: vi.fn(),
  headers: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies, headers: mocks.headers }));
vi.mock("../../src/server/config", () => ({
  getApplicationOrigin: () => "https://embel.test",
  getSupabaseConfiguration: () => ({ url: "https://fixture.supabase.co", publishableKey: "sb_publishable_fixture" }),
  shouldUseSecureSessionCookies: () => true,
}));

import { accessTokenExpiry, appAccessToken } from "../../src/server/auth/app-token";
import { createRouteAuthClient } from "../../src/server/auth/client";
import { assertMutationOrigin } from "../../src/server/http/request";

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = [part({ alg: "HS256" }), part({ exp: 4_102_444_800, sub: "user-1" }), "c2lnbmF0dXJl"].join(".");
const headersWith = (authorization?: string) => new Headers(authorization ? { authorization } : {});

describe("reading the iPhone app's access token", () => {
  it("returns the token from a Bearer header, whatever the scheme's case", () => {
    expect(appAccessToken(headersWith(`Bearer ${token}`))).toBe(token);
    expect(appAccessToken(headersWith(`bearer ${token}`))).toBe(token);
  });

  it("returns null when there is no Bearer header, so the website's cookies are used", () => {
    expect(appAccessToken(headersWith())).toBeNull();
    expect(appAccessToken(headersWith("Basic dXNlcjpwYXNz"))).toBeNull();
  });

  it("refuses a Bearer header that is not a well-formed token", () => {
    for (const value of [
      "Bearer",
      "Bearer ",
      "Bearer abc",
      `Bearer ${token} extra`,
      `Bearer ${"a".repeat(16_385)}.b.c`,
    ])
      expect(() => appAccessToken(headersWith(value)), value).toThrowError(
        expect.objectContaining({ code: "unauthenticated" }),
      );
  });

  it("reads the expiry claim, and nothing from a token it cannot decode", () => {
    expect(accessTokenExpiry(token)).toBe(4_102_444_800);
    expect(accessTokenExpiry("a.b.c")).toBeNull();
    expect(accessTokenExpiry([part({}), part({ exp: "soon" }), "x"].join("."))).toBeNull();
  });
});

describe("the route client for an app request", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
    mocks.createClient.mockReturnValue({ kind: "app" });
    mocks.createServerClient.mockReturnValue({ kind: "cookies" });
  });

  it("acts with the Bearer token and never touches the cookie store", async () => {
    mocks.headers.mockResolvedValue(headersWith(`Bearer ${token}`));
    const client = await createRouteAuthClient();
    expect(client).toEqual({ kind: "app" });
    expect(mocks.createServerClient).not.toHaveBeenCalled();
    expect(mocks.cookies).not.toHaveBeenCalled();
    const [url, key, options] = mocks.createClient.mock.calls[0]!;
    expect([url, key]).toEqual(["https://fixture.supabase.co", "sb_publishable_fixture"]);
    expect(options.global.headers).toEqual({ Authorization: `Bearer ${token}` });
    expect(options.auth.autoRefreshToken).toBe(false);
    // The session store holds this request's token only, for callers that read auth.getSession().
    const stored = JSON.parse(options.auth.storage.getItem(options.auth.storageKey));
    expect(stored).toMatchObject({ access_token: token, refresh_token: "", expires_at: 4_102_444_800 });
  });

  it("uses the browser's cookies when no Bearer header is sent", async () => {
    mocks.headers.mockResolvedValue(headersWith());
    expect(await createRouteAuthClient()).toEqual({ kind: "cookies" });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("refuses a token whose expiry cannot be read", async () => {
    mocks.headers.mockResolvedValue(headersWith(`Bearer ${[part({}), part({}), "x"].join(".")}`));
    await expect(createRouteAuthClient()).rejects.toMatchObject({ code: "unauthenticated" });
  });
});

describe("the origin check", () => {
  const request = (headers: Record<string, string>) =>
    new Request("https://embel.test/api/projects", { method: "POST", headers });

  it("does not apply to a request that authenticates with the app's Bearer token", () => {
    expect(() => assertMutationOrigin(request({ authorization: `Bearer ${token}` }))).not.toThrow();
  });

  it("still refuses a browser request from another origin, or with none", () => {
    expect(() => assertMutationOrigin(request({ origin: "https://evil.test" }))).toThrowError(
      expect.objectContaining({ code: "forbidden_origin" }),
    );
    expect(() => assertMutationOrigin(request({}))).toThrowError(expect.objectContaining({ code: "forbidden_origin" }));
  });

  it("refuses a malformed Bearer header rather than skipping the check", () => {
    expect(() =>
      assertMutationOrigin(request({ authorization: "Bearer nope", origin: "https://evil.test" })),
    ).toThrowError(expect.objectContaining({ code: "unauthenticated" }));
  });
});
