import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({
  context: vi.fn(),
  list: vi.fn(),
  transfer: vi.fn(),
  admin: vi.fn(),
  follow: vi.fn(),
}));
vi.mock("@/server/auth/context", () => ({ getVerifiedAccountContext: mock.context }));
vi.mock("@/server/account/admin", () => ({ accountAdminClient: mock.admin }));
vi.mock("@/server/billing/customer-email", () => ({ followOwnerEmail: mock.follow }));
vi.mock("@/server/workspaces/transfer", () => ({
  listTransferCandidates: mock.list,
  transferWorkspace: mock.transfer,
}));
import { GET, POST } from "@/app/api/workspaces/[workspaceId]/transfer/route";
import { ApiError } from "@/server/http/errors";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const W = "11111111-1111-4111-8111-111111111111";
const params = (workspaceId = W) => ({ params: Promise.resolve({ workspaceId }) });
const post = (body: unknown = { newOwnerId: C }, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3105/api/workspaces/${W}/transfer`, {
    method: "POST",
    headers: { origin: "http://localhost:3105", "content-type": "application/json", "X-Embel-Account": A, ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("APP_ORIGIN", "http://localhost:3105");
  mock.context.mockResolvedValue({ client: { name: "person" }, user: { id: A } });
  mock.transfer.mockResolvedValue({ workspaceId: W, ownerId: C, freeAllowanceEnded: false });
  mock.list.mockResolvedValue([{ userId: C, email: "cy@example.test", name: "Cy" }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("workspace transfer route", () => {
  it("lists the members the owner can choose", async () => {
    const response = await GET(
      new Request(`http://localhost:3105/api/workspaces/${W}/transfer`, { headers: { "X-Embel-Account": A } }),
      params(),
    );
    expect(await response.json()).toEqual({ members: [{ userId: C, email: "cy@example.test", name: "Cy" }] });
    expect(mock.list).toHaveBeenCalledWith({ name: "person" }, W);
  });

  it("transfers with the person's own login, and billing follows through the server key", async () => {
    const response = await POST(post(), params());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ workspaceId: W, ownerId: C, freeAllowanceEnded: false });
    expect(mock.transfer).toHaveBeenCalledWith({ name: "person" }, W, C, expect.any(Function));
    const follow = mock.transfer.mock.calls[0]![3] as (id: string, email: string | null) => Promise<unknown>;
    mock.admin.mockReturnValue({ name: "admin" });
    await follow(W, "cy@example.test");
    expect(mock.follow).toHaveBeenCalledWith({ name: "admin" }, W, "cy@example.test");
  });

  it("refuses foreign origins, another account and malformed input", async () => {
    expect((await POST(post(undefined, { origin: "https://foreign.invalid" }), params())).status).toBe(403);
    expect((await POST(post(undefined, { "X-Embel-Account": C }), params())).status).toBe(401);
    expect((await POST(post({ newOwnerId: C, role: "owner" }), params())).status).toBe(422);
    expect((await POST(post(), params("nope"))).status).toBe(404);
    expect(mock.transfer).not.toHaveBeenCalled();
  });

  it("passes on refusals", async () => {
    for (const [code, status] of [
      ["transfer_member_required", 422],
      ["transfer_owner_limit", 409],
      ["not_found", 404],
    ] as const) {
      mock.transfer.mockRejectedValueOnce(new ApiError(code));
      expect((await POST(post(), params())).status).toBe(status);
    }
  });
});
