import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({
  context: vi.fn(),
  requested: vi.fn(),
  resolve: vi.fn(),
  rpc: vi.fn(),
  deleteWorkspace: vi.fn(),
}));
vi.mock("@/server/auth/context", () => ({
  getVerifiedAccountContext: mock.context,
  requestedWorkspace: mock.requested,
  resolveWorkspace: mock.resolve,
}));
vi.mock("@/server/workspaces/deletion", () => ({ deleteOwnedWorkspace: mock.deleteWorkspace }));
vi.mock("@/server/account/admin", () => ({ accountAdminClient: () => ({ admin: true }) }));
import { GET as list, POST as create } from "@/app/api/workspaces/route";
import { PUT as choose } from "@/app/api/workspaces/current/route";
import { DELETE as remove, PATCH as rename } from "@/app/api/workspaces/[workspaceId]/route";
import { ApiError } from "@/server/http/errors";

// Workspaces, part 3 (docs/workspaces-part3-contract.md). Obvious fakes: no database, no Stripe.
const ORIGIN = "http://localhost:3105";
const PERSON = "a1a1a1a1-0000-4000-8000-0000000000a1";
const FIRST = "f1f1f1f1-0000-4000-8000-0000000000f1";
const OTHER = "0b0b0b0b-0000-4000-8000-0000000000b0";
const NEW = "1e1e1e1e-0000-4000-8000-0000000001e1";
type Row = { id: string; name: string; role: "owner" | "member"; first: boolean; member_count: number };
let rows: Row[];
const summary = (row: Row) => ({
  id: row.id,
  name: row.name,
  role: row.role,
  first: row.first,
  memberCount: row.member_count,
});

function request(
  path: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = { origin: ORIGIN, "X-Embel-Account": PERSON },
) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const params = (workspaceId: string) => ({ params: Promise.resolve({ workspaceId }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("APP_ORIGIN", ORIGIN);
  rows = [
    { id: FIRST, name: "My workspace", role: "owner", first: true, member_count: 1 },
    { id: OTHER, name: "Agency", role: "owner", first: false, member_count: 1 },
  ];
  mock.context.mockResolvedValue({ client: { rpc: mock.rpc }, user: { id: PERSON } });
  mock.requested.mockResolvedValue(null);
  mock.resolve.mockResolvedValue(FIRST);
  mock.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if (name === "list_my_workspaces") return { data: rows, error: null };
    if (name === "create_workspace") {
      if (rows.filter((row) => row.role === "owner").length >= 5)
        return { data: null, error: { code: "55000", message: "workspace_limit" } };
      rows.push({ id: NEW, name: args.p_name!, role: "owner", first: false, member_count: 1 });
      return { data: NEW, error: null };
    }
    if (name === "rename_workspace" || name === "set_current_workspace") {
      const row = rows.find((entry) => entry.id === args.p_workspace_id);
      if (!row || (name === "rename_workspace" && row.role !== "owner"))
        return { data: null, error: { code: "P0002", message: "not_found" } };
      if (name === "rename_workspace") row.name = args.p_name!;
      return { data: row.id, error: null };
    }
    throw new Error(`unexpected ${name}`);
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/workspaces", () => {
  it("lists the person's workspaces with the one this tab works in", async () => {
    const response = await list(request("/api/workspaces", "GET", undefined, {}));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ workspaceId: FIRST, workspaces: rows.map(summary) });
    expect(mock.resolve).toHaveBeenCalledWith(expect.anything(), null, "fallback");
  });
});

describe("POST /api/workspaces", () => {
  it("creates a workspace the person owns, which becomes the current one", async () => {
    const response = await create(request("/api/workspaces", "POST", { name: "  Studio clients  " }));
    expect(response.status).toBe(201);
    expect(mock.rpc).toHaveBeenCalledWith("create_workspace", { p_name: "Studio clients" });
    const body = await response.json();
    expect(body.workspace).toEqual({ id: NEW, name: "Studio clients", role: "owner", first: false, memberCount: 1 });
    expect(body.workspaceId).toBe(NEW);
    expect(body.workspaces.map((entry: { id: string }) => entry.id)).toEqual([FIRST, OTHER, NEW]);
  });

  it("needs the same origin, the person's fence and a valid name", async () => {
    expect((await create(request("/api/workspaces", "POST", { name: "Taken" }, {}))).status).toBe(403);
    expect((await create(request("/api/workspaces", "POST", { name: "Taken" }, { origin: ORIGIN }))).status).toBe(401);
    expect(
      (
        await create(
          request("/api/workspaces", "POST", { name: "Taken" }, { origin: ORIGIN, "X-Embel-Account": OTHER }),
        )
      ).status,
    ).toBe(401);
    for (const name of ["", "   ", "x".repeat(81), "Line\nbreak"])
      expect((await create(request("/api/workspaces", "POST", { name }))).status, JSON.stringify(name)).toBe(422);
    expect((await create(request("/api/workspaces", "POST", { name: "Ok", ownerId: OTHER }))).status).toBe(422);
    expect(mock.rpc).not.toHaveBeenCalledWith("create_workspace", expect.anything());
  });

  it("answers workspace_limit past five owned workspaces", async () => {
    rows.push(
      ...["c", "d", "e"].map((letter) => ({
        id: `${letter.repeat(8)}-0000-4000-8000-000000000000`,
        name: letter,
        role: "owner" as const,
        first: false,
        member_count: 1,
      })),
    );
    const response = await create(request("/api/workspaces", "POST", { name: "Sixth" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "workspace_limit" } });
  });
});

describe("PATCH /api/workspaces/[workspaceId]", () => {
  it("renames a workspace the person owns", async () => {
    const response = await rename(
      request(`/api/workspaces/${OTHER}`, "PATCH", { name: "Agency clients" }),
      params(OTHER),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      workspace: { id: OTHER, name: "Agency clients" },
      workspaceId: FIRST,
    });
  });

  it("refuses a member, a stranger and a malformed id like a missing workspace", async () => {
    rows[1]!.role = "member";
    expect((await rename(request(`/api/workspaces/${OTHER}`, "PATCH", { name: "Taken" }), params(OTHER))).status).toBe(
      404,
    );
    expect((await rename(request(`/api/workspaces/${NEW}`, "PATCH", { name: "Taken" }), params(NEW))).status).toBe(404);
    expect((await rename(request("/api/workspaces/x", "PATCH", { name: "Taken" }), params("x"))).status).toBe(404);
    expect(
      (await rename(request(`/api/workspaces/${OTHER}`, "PATCH", { name: "Taken" }, { origin: ORIGIN }), params(OTHER)))
        .status,
    ).toBe(401);
  });
});

describe("PUT /api/workspaces/current", () => {
  it("remembers a workspace the person belongs to, and refuses any other", async () => {
    const response = await choose(request("/api/workspaces/current", "PUT", { workspaceId: OTHER.toUpperCase() }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ workspaceId: OTHER, workspaces: rows.map(summary) });
    expect(mock.rpc).toHaveBeenCalledWith("set_current_workspace", { p_workspace_id: OTHER });
    expect((await choose(request("/api/workspaces/current", "PUT", { workspaceId: NEW }))).status).toBe(404);
    expect((await choose(request("/api/workspaces/current", "PUT", { workspaceId: OTHER }, {}))).status).toBe(403);
  });
});

describe("DELETE /api/workspaces/[workspaceId]", () => {
  it("deletes the workspace with the server key and answers where the person is now", async () => {
    mock.requested.mockResolvedValue(OTHER);
    mock.deleteWorkspace.mockImplementation(async () => {
      rows = rows.filter((row) => row.id !== OTHER);
    });
    const response = await remove(request(`/api/workspaces/${OTHER}`, "DELETE", {}), params(OTHER));
    expect(response.status).toBe(200);
    expect(mock.deleteWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ rpc: mock.rpc }),
      OTHER,
      { admin: true },
      expect.any(Function),
    );
    // The tab named the deleted workspace: it lands in the person's current one.
    expect(mock.resolve).toHaveBeenLastCalledWith(expect.anything(), null, "fallback");
    expect(await response.json()).toEqual({ deleted: OTHER, workspaceId: FIRST, workspaces: [summary(rows[0]!)] });
  });

  it("passes on refusals and unfinished deletions without detail", async () => {
    for (const [code, status] of [
      ["first_workspace", 409],
      ["not_found", 404],
      ["workspace_deletion_incomplete", 503],
    ] as const) {
      mock.deleteWorkspace.mockRejectedValueOnce(new ApiError(code));
      const response = await remove(request(`/api/workspaces/${FIRST}`, "DELETE", {}), params(FIRST));
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error: { code } });
    }
    expect(
      (await remove(request(`/api/workspaces/${OTHER}`, "DELETE", {}, { origin: ORIGIN }), params(OTHER))).status,
    ).toBe(401);
  });
});
