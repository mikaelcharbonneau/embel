import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const doubles = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  getUser: vi.fn(),
  cookies: vi.fn(),
  headers: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: doubles.createServerClient }));
vi.mock("next/headers", () => ({ cookies: doubles.cookies, headers: doubles.headers }));
import { GET as handle } from "../../src/app/api/session/route";
import { SESSION_STATE_HEADER } from "../../src/components/auth/session-state";

const GET = (headers: HeadersInit = {}) => {
  doubles.headers.mockResolvedValue(new Headers(headers));
  return handle(new Request("http://localhost/api/session", { headers }));
};
// The person's workspaces: their first one (a random id since part 3) and one they were invited to.
const FIRST = "f1f1f1f1-0000-4000-8000-000000000001";
const SHARED = "5a5a5a5a-0000-4000-8000-000000000002";
const rows = [
  { id: FIRST, name: "Ada’s workspace", role: "owner", first: true, member_count: 1 },
  { id: SHARED, name: "Studio", role: "member", first: false, member_count: 3 },
];
const workspaces = [
  { id: FIRST, name: "Ada’s workspace", role: "owner", first: true, memberCount: 1 },
  { id: SHARED, name: "Studio", role: "member", first: false, memberCount: 3 },
];
/** public.current_workspace: the requested workspace while the person belongs to it, else their saved one. */
function database(saved = FIRST) {
  doubles.rpc.mockImplementation(async (name: string, args: { p_requested?: string } = {}) => {
    if (name === "list_my_workspaces") return { data: rows, error: null };
    if (name === "current_workspace")
      return { data: rows.some((row) => row.id === args.p_requested) ? args.p_requested : saved, error: null };
    throw new Error(`unexpected ${name}`);
  });
}

describe("verified account session endpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_local_fixture");
    vi.stubEnv("EMBEL_ACCOUNT_ENROLLMENT_ENABLED", "false");
    doubles.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
    doubles.createServerClient.mockReturnValue({ auth: { getUser: doubles.getUser }, rpc: doubles.rpc });
    database();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns only the verified user ID, the person's workspaces and the current one, and prevents caching", async () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    doubles.getUser.mockResolvedValue({
      data: {
        user: {
          id,
          email: "local-fixture@example.invalid",
          email_confirmed_at: "2026-10-13T10:00:00Z",
          user_metadata: { owner: "untrusted" },
        },
      },
      error: null,
    });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ user: { id }, workspaceId: FIRST, workspaces });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(doubles.getUser).toHaveBeenCalledOnce();
  });

  it("returns 401 for signed-out, anonymous, unconfirmed and invalid sessions", async () => {
    for (const result of [
      { data: { user: null }, error: null },
      { data: { user: { id: "anonymous", is_anonymous: true } }, error: null },
      { data: { user: { id: "unconfirmed", is_anonymous: false, email_confirmed_at: null } }, error: null },
      { data: { user: null }, error: { status: 401, message: "private-auth-diagnostic" } },
    ]) {
      doubles.getUser.mockResolvedValue(result);
      const response = await GET();
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain("private-auth-diagnostic");
    }
  });

  it("answers the app shell's signed-out check without a 401, and only for a signed-out visitor", async () => {
    for (const result of [
      { data: { user: null }, error: null },
      { data: { user: { id: "anonymous", is_anonymous: true } }, error: null },
      { data: { user: null }, error: { status: 401, message: "private-auth-diagnostic" } },
    ]) {
      doubles.getUser.mockResolvedValue(result);
      const response = await GET({ [SESSION_STATE_HEADER]: "1" });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ authenticated: false });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    doubles.getUser.mockResolvedValue({
      data: { user: null },
      error: { status: 503, message: "private-auth-diagnostic" },
    });
    expect((await GET({ [SESSION_STATE_HEADER]: "1" })).status).toBe(503);
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    doubles.getUser.mockResolvedValue({
      data: { user: { id, email_confirmed_at: "2026-10-13T10:00:00Z" } },
      error: null,
    });
    expect(await (await GET({ [SESSION_STATE_HEADER]: "1" })).json()).toEqual({
      user: { id },
      workspaceId: FIRST,
      workspaces,
    });
  });

  it("never advertises the retired per-customer enrollment, whatever the environment says", async () => {
    vi.stubEnv("EMBEL_ACCOUNT_ENROLLMENT_ENABLED", "true");
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    doubles.getUser.mockResolvedValue({
      data: { user: { id, email_confirmed_at: "2026-10-13T10:00:00Z" } },
      error: null,
    });
    expect(await (await GET()).json()).toEqual({ user: { id }, workspaceId: FIRST, workspaces });
    expect(doubles.createServerClient).toHaveBeenCalledOnce();
  });

  it("keeps the tab's workspace while the person belongs to it, and otherwise answers their current one", async () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    doubles.getUser.mockResolvedValue({
      data: { user: { id, email_confirmed_at: "2026-10-13T10:00:00Z" } },
      error: null,
    });
    const named = (workspace: string) => GET({ "X-Embel-Workspace": workspace });
    expect((await (await named(SHARED)).json()).workspaceId).toBe(SHARED);
    expect(doubles.rpc).toHaveBeenCalledWith("current_workspace", { p_requested: SHARED });
    // Removed from it, or deleted elsewhere: the session check is how the tab finds its way back.
    expect((await (await named("dddddddd-0000-4000-8000-00000000000d")).json()).workspaceId).toBe(FIRST);
    // A damaged header is ignored here (other routes refuse it).
    expect((await (await named("not-a-workspace")).json()).workspaceId).toBe(FIRST);
    // Never a workspace that is not in the person's list.
    doubles.rpc.mockImplementation(async (name: string) =>
      name === "list_my_workspaces" ? { data: rows, error: null } : { data: SHARED.replace("5a", "6b"), error: null },
    );
    expect((await GET()).status).toBe(409);
  });

  it("returns 503 without constructing a client when configuration is absent", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    expect((await GET()).status).toBe(503);
    expect(doubles.createServerClient).not.toHaveBeenCalled();
  });

  it("distinguishes unavailable Auth from signed-out sessions and redacts diagnostics", async () => {
    for (const error of [{ status: 503 }, { status: 429 }, { name: "AuthRetryableFetchError", status: 0 }]) {
      doubles.getUser.mockResolvedValue({
        data: { user: null },
        error: { ...error, message: "private-auth-diagnostic" },
      });
      const response = await GET();
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("private-auth-diagnostic");
    }
    doubles.getUser.mockRejectedValue(new Error("private-network-diagnostic"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private-network-diagnostic");
  });
});
