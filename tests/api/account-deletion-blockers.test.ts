import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ context: vi.fn(), admin: vi.fn(), rpc: vi.fn() }));
vi.mock("@/server/auth/context", () => ({ getVerifiedAccountContext: mock.context }));
vi.mock("@/server/account/admin", () => ({ accountAdminClient: mock.admin }));
import { GET } from "@/app/api/account/deletion/route";

// GET /api/account/deletion: the workspaces that block deleting the account (docs/account-deletion.md).
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const W = "11111111-1111-4111-8111-111111111111";
const request = (headers: Record<string, string> = { "X-Embel-Account": A }, query = "") =>
  new Request(`http://localhost:3105/api/account/deletion${query}`, { headers });

beforeEach(() => {
  vi.resetAllMocks();
  mock.context.mockResolvedValue({ client: {}, user: { id: A } });
  mock.admin.mockReturnValue({ rpc: mock.rpc });
  mock.rpc.mockResolvedValue({
    data: [{ workspace_id: W.toUpperCase(), name: "Studio", member_count: 3 }],
    error: null,
  });
});
afterEach(() => vi.restoreAllMocks());

describe("what blocks deleting the account", () => {
  it("lists the signed-in person's workspaces that others use, privately", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ workspaces: [{ id: W, name: "Studio", memberCount: 3 }] });
    expect(mock.rpc).toHaveBeenCalledWith("account_deletion_blockers", { p_owner: A });
  });

  it("answers only for the session's own account", async () => {
    expect((await GET(request({ "X-Embel-Account": W }))).status).toBe(401);
    expect((await GET(request(undefined, `?owner=${W}`))).status).toBe(422);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it("says the check is unavailable without details when the database fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mock.rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "PRIVATE DETAIL" } });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("PRIVATE");
    logged.mockRestore();
  });
});
