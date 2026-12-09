import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mock = vi.hoisted(() => ({ context: vi.fn(), admin: vi.fn(), send: vi.fn() }));
vi.mock("@/server/auth/context", () => ({ getVerifiedAccountContext: mock.context }));
vi.mock("@/server/account/admin", () => ({ accountAdminClient: mock.admin }));
vi.mock("@/server/email/send", () => ({ sendEmail: mock.send }));
import { GET as listMembers } from "@/app/api/workspaces/[workspaceId]/members/route";
import { DELETE as removeMember } from "@/app/api/workspaces/[workspaceId]/members/[userId]/route";
import { POST as invite } from "@/app/api/workspaces/[workspaceId]/invitations/route";
import { POST as createLink } from "@/app/api/workspaces/[workspaceId]/invitations/link/route";
import { DELETE as revoke } from "@/app/api/workspaces/[workspaceId]/invitations/[invitationId]/route";
import { POST as preview } from "@/app/api/invitations/preview/route";
import { POST as accept } from "@/app/api/invitations/accept/route";
import { hashInvitationToken } from "@/server/workspaces/members";
import { ApiError } from "@/server/http/errors";

// Workspaces, part 5: the member and invitation routes (docs/workspace-invitations.md). The database is a stub; its
// own rules are tested in tests/database/workspace-invitations.test.ts. Obvious fakes only.
const ORIGIN = "http://localhost:3105";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const WORKSPACE = "3f1c2b8e-5d4a-4c6b-9e7f-0a1b2c3d4e5f";
const INVITATION = "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d";
const TOKEN = "Tok3n_for-tests_only_".padEnd(43, "0");

let rpc: ReturnType<typeof vi.fn>;
let adminRpc: ReturnType<typeof vi.fn>;
let logged: string[];

const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });
function request(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string>; query?: string } = {},
) {
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  return new Request(`${ORIGIN}${path}${init.query ?? ""}`, {
    method: init.method ?? "GET",
    headers: {
      origin: ORIGIN,
      "X-Embel-Account": ME,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...init.headers,
    },
    ...(body === undefined ? {} : { body }),
  });
}
const overview = {
  workspace: { id: WORKSPACE, name: "Studio North", role: "owner" },
  plan: { id: "pro", name: "Pro" },
  seats: { members: 2, pending: 1, limit: 3 },
  members: [
    { userId: ME, name: "Ada Lovelace", email: "ada@example.test", role: "owner", joinedAt: "2026-12-01T10:00:00Z" },
    { userId: OTHER, name: null, email: "member@example.test", role: "member", joinedAt: "2026-12-02T10:00:00Z" },
  ],
  invitations: [
    {
      id: INVITATION,
      email: "pending@example.test",
      createdAt: "2026-12-02T10:00:00Z",
      expiresAt: "2026-12-09T10:00:00Z",
      expired: false,
    },
  ],
  link: null,
};
const invitedRow = (email: string) => ({
  invitation_id: INVITATION,
  email: email.toLowerCase(),
  created_at: "2026-12-02T10:00:00Z",
  expires_at: "2026-12-09T10:00:00Z",
  workspace_name: "Studio North",
  inviter_name: "Ada Lovelace",
});

// The clock stands still on the day these invitations were made, so their seven days never run out under the tests.
const NOW = new Date("2026-12-02T10:00:00Z");

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubEnv("APP_ORIGIN", ORIGIN);
  rpc = vi.fn(async () => ({ data: null, error: null }));
  adminRpc = vi.fn(async () => ({ data: [], error: null }));
  mock.context.mockResolvedValue({ client: { rpc }, user: { id: ME, email: "ada@example.test" } });
  mock.admin.mockReturnValue({ rpc: adminRpc });
  mock.send.mockResolvedValue({ status: "sent", id: "email-1" });
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET members", () => {
  // The database answers the members list the same way to everyone in the workspace; the invitations only to the owner.
  const database = async (name: string) => {
    if (name === "list_workspace_members") {
      const { plan, seats, members } = overview;
      return { data: { workspace: { id: WORKSPACE, name: "Studio North" }, plan, seats, members }, error: null };
    }
    if (name === "list_workspace_invitations")
      return { data: { invitations: overview.invitations, link: overview.link }, error: null };
    return { data: null, error: { message: "unexpected", code: "XX000" } };
  };

  it("answers the owner the members, pending invitations and link, privately", async () => {
    rpc.mockImplementation(database);
    const response = await listMembers(
      request(`/api/workspaces/${WORKSPACE}/members`),
      params({ workspaceId: WORKSPACE }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(rpc.mock.calls).toEqual([
      ["list_workspace_members", { p_workspace_id: WORKSPACE }],
      ["list_workspace_invitations", { p_workspace_id: WORKSPACE }],
    ]);
    const body = await response.json();
    expect(body.workspace).toEqual({ id: WORKSPACE, name: "Studio North", role: "owner" });
    expect(body.members).toHaveLength(2);
    expect(body.invitations).toHaveLength(1);
  });

  it("answers a member the members only, without asking for the invitations", async () => {
    rpc.mockImplementation(database);
    mock.context.mockResolvedValue({ client: { rpc }, user: { id: OTHER, email: "member@example.test" } });
    const body = await (
      await listMembers(request(`/api/workspaces/${WORKSPACE}/members`), params({ workspaceId: WORKSPACE }))
    ).json();
    expect(body.workspace.role).toBe("member");
    expect(body.invitations).toBeNull();
    expect(body.link).toBeNull();
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["list_workspace_members"]);
  });

  it("is not found for a workspace the person doesn't belong to, or an id that isn't one", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "not_found", code: "P0002" } });
    const foreign = await listMembers(
      request(`/api/workspaces/${WORKSPACE}/members`),
      params({ workspaceId: WORKSPACE }),
    );
    expect(foreign.status).toBe(404);
    const garbage = await listMembers(request("/api/workspaces/nope/members"), params({ workspaceId: "nope" }));
    expect(garbage.status).toBe(404);
  });

  it("needs a signed-in, confirmed account", async () => {
    mock.context.mockRejectedValue(new ApiError("unauthenticated"));
    const response = await listMembers(
      request(`/api/workspaces/${WORKSPACE}/members`),
      params({ workspaceId: WORKSPACE }),
    );
    expect(response.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("POST invitations (by email)", () => {
  const path = `/api/workspaces/${WORKSPACE}/invitations`;
  const send = (email: string, headers: Record<string, string> = {}) =>
    invite(request(path, { method: "POST", body: { email }, headers }), params({ workspaceId: WORKSPACE }));

  it("invites, sends the email and answers without the token", async () => {
    rpc.mockResolvedValue({ data: [invitedRow("new@example.test")], error: null });
    const response = await send("new@example.test");
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body).toEqual({
      invitation: {
        id: INVITATION,
        email: "new@example.test",
        createdAt: "2026-12-02T10:00:00.000Z",
        expiresAt: "2026-12-09T10:00:00.000Z",
        expired: false,
      },
      delivery: "sent",
    });
    const email = mock.send.mock.calls[0]![0] as { text: string; to: string };
    expect(email.to).toBe("new@example.test");
    const token = /#t=([A-Za-z0-9_-]{43})/u.exec(email.text)![1]!;
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_token_hash: hashInvitationToken(token) });
    expect(logged.join("\n")).not.toContain(token);
  });

  it("answers the same way whether or not the address has an account", async () => {
    // The route never looks the address up: one database call, no Auth lookup, and identical answers.
    rpc.mockImplementation(async (_name: string, args: { p_email: string }) => ({
      data: [invitedRow(args.p_email)],
      error: null,
    }));
    const known = await send("ada.friend@example.test");
    const unknown = await send("nobody@example.test");
    expect(known.status).toBe(unknown.status);
    const [a, b] = [await known.json(), await unknown.json()];
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    expect({ ...a, invitation: { ...a.invitation, email: "" } }).toEqual({
      ...b,
      invitation: { ...b.invitation, email: "" },
    });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["invite_workspace_member", "invite_workspace_member"]);
    expect(mock.admin).not.toHaveBeenCalled();
  });

  it("offers the invitation's own link when email isn't available here", async () => {
    rpc.mockResolvedValue({ data: [invitedRow("new@example.test")], error: null });
    mock.send.mockResolvedValue({ status: "unavailable" });
    const body = await (await send("new@example.test")).json();
    expect(body.delivery).toBe("unavailable");
    expect(body.url).toMatch(new RegExp(`^${ORIGIN}/invite#t=[A-Za-z0-9_-]{43}$`, "u"));
  });

  it.each([
    ["workspace_full", 409],
    ["invitation_limit", 429],
    ["already_member", 409],
    ["not_found", 404],
  ])("answers the database's %s with %i", async (message, status) => {
    rpc.mockResolvedValue({ data: null, error: { message, code: "PT409" } });
    const response = await send("new@example.test");
    expect(response.status).toBe(status);
    expect((await response.json()).error.code).toBe(message);
    expect(mock.send).not.toHaveBeenCalled();
  });

  it("refuses another site, a stale tab of another account and a malformed address", async () => {
    expect((await send("new@example.test", { origin: "https://evil.example" })).status).toBe(403);
    expect((await send("new@example.test", { "X-Embel-Account": OTHER })).status).toBe(401);
    expect((await send("not an email")).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("POST invitations/link", () => {
  it("makes the link and gives it once, with the token in the fragment", async () => {
    rpc.mockResolvedValue({
      data: [{ invitation_id: INVITATION, created_at: "2026-12-02T10:00:00Z", expires_at: "2026-12-09T10:00:00Z" }],
      error: null,
    });
    const response = await createLink(
      request(`/api/workspaces/${WORKSPACE}/invitations/link`, { method: "POST", body: {} }),
      params({ workspaceId: WORKSPACE }),
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    const token = /#t=([A-Za-z0-9_-]{43})$/u.exec(body.url)![1]!;
    expect(rpc).toHaveBeenCalledWith("create_workspace_invite_link", {
      p_workspace_id: WORKSPACE,
      p_token_hash: hashInvitationToken(token),
    });
    expect(logged.join("\n")).not.toContain(token);
  });

  it("is owner only (a member is told it's not found)", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "not_found", code: "P0002" } });
    const response = await createLink(
      request(`/api/workspaces/${WORKSPACE}/invitations/link`, { method: "POST", body: {} }),
      params({ workspaceId: WORKSPACE }),
    );
    expect(response.status).toBe(404);
  });
});

describe("DELETE invitations/[invitationId] and members/[userId]", () => {
  it("cancels an invitation", async () => {
    rpc.mockResolvedValue({ data: INVITATION, error: null });
    const response = await revoke(
      request(`/api/workspaces/${WORKSPACE}/invitations/${INVITATION}`, { method: "DELETE" }),
      params({ workspaceId: WORKSPACE, invitationId: INVITATION }),
    );
    expect(await response.json()).toEqual({ revoked: INVITATION });
    expect(rpc).toHaveBeenCalledWith("revoke_workspace_invitation", {
      p_workspace_id: WORKSPACE,
      p_invitation_id: INVITATION,
    });
  });

  it("removes another member, or leaves for the person themselves", async () => {
    rpc.mockResolvedValueOnce({ data: OTHER, error: null }).mockResolvedValueOnce({ data: ME, error: null });
    const removed = await removeMember(
      request(`/api/workspaces/${WORKSPACE}/members/${OTHER}`, { method: "DELETE" }),
      params({ workspaceId: WORKSPACE, userId: OTHER }),
    );
    expect(await removed.json()).toEqual({ removed: OTHER, left: false });
    const left = await removeMember(
      request(`/api/workspaces/${WORKSPACE}/members/${ME}`, { method: "DELETE" }),
      params({ workspaceId: WORKSPACE, userId: ME }),
    );
    expect(await left.json()).toEqual({ removed: ME, left: true });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(["remove_workspace_member", "leave_workspace"]);
  });

  it("refuses leaving the person's only workspace", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "last_workspace", code: "PT409" } });
    const response = await removeMember(
      request(`/api/workspaces/${WORKSPACE}/members/${ME}`, { method: "DELETE" }),
      params({ workspaceId: WORKSPACE, userId: ME }),
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("last_workspace");
  });

  it("refuses the owner leaving", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "owner_cannot_leave", code: "PT409" } });
    const response = await removeMember(
      request(`/api/workspaces/${WORKSPACE}/members/${ME}`, { method: "DELETE" }),
      params({ workspaceId: WORKSPACE, userId: ME }),
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("owner_cannot_leave");
  });
});

describe("POST /api/invitations/preview", () => {
  const ask = (body: unknown, query = "") =>
    preview(request("/api/invitations/preview", { method: "POST", body, headers: { "X-Embel-Account": "" }, query }));

  it("works before sign-in, on the server's service login, and masks the address", async () => {
    adminRpc.mockResolvedValue({
      data: [
        {
          kind: "email",
          state: "open",
          workspace_name: "Studio North",
          inviter_name: "Ada Lovelace",
          email: "invitee@example.test",
          expires_at: "2026-12-09T10:00:00Z",
        },
      ],
      error: null,
    });
    const response = await ask({ token: TOKEN });
    expect(response.status).toBe(200);
    expect((await response.json()).invitation).toEqual({
      kind: "email",
      state: "open",
      workspaceName: "Studio North",
      inviterName: "Ada Lovelace",
      sentTo: "i•••@e•••.test",
      expiresAt: "2026-12-09T10:00:00.000Z",
    });
    expect(adminRpc).toHaveBeenCalledWith("workspace_invitation_preview", { p_token_hash: hashInvitationToken(TOKEN) });
    expect(mock.context).not.toHaveBeenCalled();
  });

  it("is not found for an unknown token and refuses a token in the address", async () => {
    expect((await ask({ token: TOKEN })).status).toBe(404);
    expect((await ask({ token: TOKEN }, `?t=${TOKEN}`)).status).toBe(422);
    expect((await ask({ token: "short" })).status).toBe(422);
  });

  it("never logs the token, even when the database fails", async () => {
    adminRpc.mockRejectedValue(Object.assign(new Error(`boom ${TOKEN}`), { code: "XX000" }));
    const response = await ask({ token: TOKEN });
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain(TOKEN);
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toContain(TOKEN);
    expect(logged.join("\n")).not.toContain(hashInvitationToken(TOKEN));
  });
});

describe("POST /api/invitations/accept", () => {
  const join = (headers: Record<string, string> = {}) =>
    accept(request("/api/invitations/accept", { method: "POST", body: { token: TOKEN }, headers }));

  it("joins with the person's own login and answers the workspace", async () => {
    rpc.mockResolvedValue({
      data: [{ workspace_id: WORKSPACE, workspace_name: "Studio North", already_member: false }],
      error: null,
    });
    const response = await join();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ workspace: { id: WORKSPACE, name: "Studio North" }, alreadyMember: false });
    expect(rpc).toHaveBeenCalledWith("accept_workspace_invitation", { p_token_hash: hashInvitationToken(TOKEN) });
    expect(mock.admin).not.toHaveBeenCalled();
  });

  it.each([
    ["invitation_expired", 410],
    ["invitation_revoked", 410],
    ["invitation_used", 409],
    ["invitation_wrong_email", 403],
    ["workspace_full", 409],
    ["not_found", 404],
  ])("answers %s with %i", async (message, status) => {
    rpc.mockResolvedValue({ data: null, error: { message, code: "PT409" } });
    const response = await join();
    expect(response.status).toBe(status);
    expect((await response.json()).error.code).toBe(message);
  });

  it("needs a signed-in account of this tab and the app's own origin", async () => {
    expect((await join({ "X-Embel-Account": OTHER })).status).toBe(401);
    expect((await join({ origin: "https://evil.example" })).status).toBe(403);
    mock.context.mockRejectedValue(new ApiError("unauthenticated"));
    expect((await join()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});
