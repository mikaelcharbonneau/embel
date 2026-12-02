import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createServerClient: vi.fn(),
  cookies: vi.fn(),
  setCookie: vi.fn(),
  headers: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));
vi.mock("next/headers", () => ({ cookies: mocks.cookies, headers: mocks.headers }));
import { getAuthenticatedContext } from "../../src/server/auth/context";

const WORKSPACE = "0c0c0c0c-0000-4000-8000-00000000000c";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_local_fixture");
  mocks.cookies.mockResolvedValue({ getAll: () => [], set: mocks.setCookie });
  mocks.createServerClient.mockImplementation(() => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }));
  mocks.headers.mockResolvedValue(new Headers());
  mocks.rpc.mockResolvedValue({ data: WORKSPACE, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("request-scoped authenticated server context", () => {
  it("gets verified users on every request and creates isolated clients", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: "owner-a", is_anonymous: false, email_confirmed_at: "2026-10-13T10:00:00Z" } },
      error: null,
    });
    const first = await getAuthenticatedContext();
    mocks.getUser.mockResolvedValue({
      data: { user: { id: "owner-b", is_anonymous: false, email_confirmed_at: "2026-10-13T10:00:00Z" } },
      error: null,
    });
    const second = await getAuthenticatedContext();
    expect(first.userId).toBe("owner-a");
    expect(second.userId).toBe("owner-b");
    expect(first.workspaceId).toBe(WORKSPACE);
    expect(mocks.rpc).toHaveBeenCalledWith("current_workspace", {});
    expect(first.client).not.toBe(second.client);
    expect(mocks.getUser).toHaveBeenCalledTimes(2);
    const options = mocks.createServerClient.mock.calls[0]?.[2];
    options.cookies.setAll([{ name: "session", value: "local_fixture", options: { httpOnly: true } }]);
    expect(mocks.setCookie).toHaveBeenCalledWith("session", "local_fixture", { httpOnly: true });
  });

  it.each([undefined, null, ""])(
    "rejects a provider-validated existing session without email confirmation (%s)",
    (emailConfirmed) => {
      mocks.getUser.mockResolvedValue({
        data: { user: { id: "owner-a", is_anonymous: false, email_confirmed_at: emailConfirmed } },
        error: null,
      });
      return expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "unauthenticated" });
    },
  );

  it.each([{ status: 429 }, { status: 503 }, { name: "AuthRetryableFetchError" }])(
    "preserves unavailable semantics for retryable Auth failure %j",
    (error) => {
      mocks.getUser.mockResolvedValue({ data: { user: null }, error });
      return expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "integration_unavailable" });
    },
  );

  it("preserves unavailable semantics for a rejected identity check", () => {
    mocks.getUser.mockRejectedValue(new Error("private transport detail"));
    return expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "integration_unavailable" });
  });

  it("rejects missing, invalid and anonymous sessions without using cookie claims as identity", async () => {
    for (const result of [
      { data: { user: null }, error: null },
      { data: { user: { id: "unverified" } }, error: new Error("bad token") },
      { data: { user: { id: "anonymous", is_anonymous: true } }, error: null },
    ]) {
      mocks.getUser.mockResolvedValue(result);
      await expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "unauthenticated" });
    }
  });

  it("does not create an auth client when the integration is absent", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    await expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "integration_unavailable" });
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });
});

// Workspaces, part 3 (docs/workspaces-part3-contract.md): which workspace a request acts in.
describe("the workspace a request acts in", () => {
  const person = "a0a0a0a0-0000-4000-8000-00000000000a";
  const named = "0d0d0d0d-0000-4000-8000-00000000000d";
  const brand = "b0b0b0b0-0000-4000-8000-00000000000b";
  const brandWorkspace = "0e0e0e0e-0000-4000-8000-00000000000e";
  beforeEach(() => {
    mocks.getUser.mockResolvedValue({
      data: { user: { id: person, is_anonymous: false, email_confirmed_at: "2026-10-13T10:00:00Z" } },
      error: null,
    });
  });
  const projects = (row: unknown) => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: row, error: null }) };
    return chain;
  };

  it("uses the workspace the browser names while the person belongs to it", async () => {
    mocks.headers.mockResolvedValue(new Headers({ "X-Embel-Workspace": named.toUpperCase() }));
    mocks.rpc.mockResolvedValue({ data: named, error: null });
    expect(await getAuthenticatedContext()).toMatchObject({ userId: person, workspaceId: named });
    expect(mocks.rpc).toHaveBeenCalledWith("current_workspace", { p_requested: named });
  });

  it("refuses a named workspace the person left instead of answering another one", async () => {
    mocks.headers.mockResolvedValue(new Headers({ "X-Embel-Workspace": named }));
    mocks.rpc.mockResolvedValue({ data: WORKSPACE, error: null });
    await expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "workspace_unavailable", status: 409 });
    mocks.headers.mockResolvedValue(new Headers({ "X-Embel-Workspace": "not-a-workspace" }));
    await expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "invalid_input" });
    // No workspace at all: not ready, never another person's.
    mocks.headers.mockResolvedValue(new Headers());
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await expect(getAuthenticatedContext()).rejects.toMatchObject({ code: "workspace_unavailable" });
  });

  it("acts in a brand's own workspace on brand routes, whatever the browser names", async () => {
    mocks.headers.mockResolvedValue(new Headers({ "X-Embel-Workspace": named }));
    mocks.createServerClient.mockImplementation(() => ({
      auth: { getUser: mocks.getUser },
      rpc: mocks.rpc,
      from: () => projects({ id: brand, owner_id: brandWorkspace }),
    }));
    expect(await getAuthenticatedContext({ projectId: brand })).toMatchObject({
      userId: person,
      workspaceId: brandWorkspace,
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    // A brand row security doesn't show (another person's, or none) is not found.
    mocks.createServerClient.mockImplementation(() => ({
      auth: { getUser: mocks.getUser },
      rpc: mocks.rpc,
      from: () => projects(null),
    }));
    await expect(getAuthenticatedContext({ projectId: brand })).rejects.toMatchObject({ code: "not_found" });
    await expect(getAuthenticatedContext({ projectId: "not-a-brand" })).rejects.toMatchObject({ code: "not_found" });
  });
});
