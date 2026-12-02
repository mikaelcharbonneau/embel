import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ context: vi.fn(), move: vi.fn(), read: vi.fn(), admin: vi.fn() }));
vi.mock("@/server/auth/context", () => ({ getVerifiedAccountContext: mock.context }));
vi.mock("@/server/account/admin", () => ({ accountAdminClient: mock.admin }));
vi.mock("@/server/workspaces/brand-move", () => ({ moveBrand: mock.move, readBrandMove: mock.read }));
import { GET, POST } from "@/app/api/projects/[projectId]/move/route";
import { ApiError } from "@/server/http/errors";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P = "11111111-1111-4111-8111-111111111111";
const T = "22222222-2222-4222-8222-222222222222";
const params = (projectId = P) => ({ params: Promise.resolve({ projectId }) });
const post = (body: unknown = { targetWorkspaceId: T }, headers: Record<string, string> = {}, query = "") =>
  new Request(`http://localhost:3105/api/projects/${P}/move${query}`, {
    method: "POST",
    headers: { origin: "http://localhost:3105", "content-type": "application/json", "X-Embel-Account": A, ...headers },
    body: JSON.stringify(body),
  });
const move = { id: "33333333-3333-4333-8333-333333333333", projectId: P, state: "completed" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("APP_ORIGIN", "http://localhost:3105");
  mock.context.mockResolvedValue({ client: { name: "person" }, user: { id: A } });
  mock.move.mockResolvedValue(move);
  mock.read.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllEnvs());

describe("brand move route", () => {
  it("moves the brand with the person's own login and answers privately", async () => {
    const response = await POST(post(), params());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ move });
    expect(mock.move).toHaveBeenCalledWith({ name: "person" }, P, T, expect.any(Function));
  });

  it("refuses foreign origins, another captured account, extra fields and bad ids before moving anything", async () => {
    expect((await POST(post(undefined, { origin: "https://foreign.invalid" }), params())).status).toBe(403);
    expect((await POST(post(undefined, { "X-Embel-Account": B }), params())).status).toBe(401);
    expect((await POST(post({ targetWorkspaceId: T, sourceWorkspaceId: B }), params())).status).toBe(422);
    expect((await POST(post({ targetWorkspaceId: "nope" }), params())).status).toBe(422);
    expect((await POST(post(undefined, {}, `?ownerId=${B}`), params())).status).toBe(422);
    expect((await POST(post(), params("not-a-brand"))).status).toBe(404);
    expect(mock.move).not.toHaveBeenCalled();
  });

  it("passes on the move's refusals and an unfinished move", async () => {
    for (const [code, status] of [
      ["brand_busy", 409],
      ["brand_linked_names", 409],
      ["move_target_unavailable", 409],
      ["brand_deleted", 409],
      ["move_incomplete", 503],
      ["not_found", 404],
    ] as const) {
      mock.move.mockRejectedValueOnce(new ApiError(code));
      const response = await POST(post(), params());
      expect(response.status).toBe(status);
      expect((await response.json()).error.code).toBe(code);
    }
  });

  it("reads the brand's latest move for the signed-in person", async () => {
    mock.read.mockResolvedValueOnce(move);
    const response = await GET(
      new Request(`http://localhost:3105/api/projects/${P}/move`, { headers: { "X-Embel-Account": A } }),
      params(),
    );
    expect(await response.json()).toEqual({ move });
    expect(mock.read).toHaveBeenCalledWith({ name: "person" }, P);
  });
});
