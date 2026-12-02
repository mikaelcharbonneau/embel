// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDialogMethods } from "../helpers/dialog-methods";
const session = vi.hoisted(() => ({ updateWorkspaces: vi.fn(), push: vi.fn() }));
vi.mock("@/components/workspace/account-session", () => ({
  useAccountSession: () => ({ updateWorkspaces: session.updateWorkspaces }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: session.push }) }));
import { WorkspaceMembersSection } from "@/components/workspaces/workspace-members-section";
import type { WorkspaceMembersOverview } from "@/domain/workspace-members";

// Workspaces, part 5: Workspace settings → Members (docs/workspace-invitations.md). Fetch is stubbed; obvious fakes.
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const WORKSPACE = "3f1c2b8e-5d4a-4c6b-9e7f-0a1b2c3d4e5f";
const INVITATION = "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d";
const LINK = "8b7c6d5e-4f3a-4b2c-9d0e-1f2a3b4c5d6e";
const URL_WITH_TOKEN = `http://localhost/invite#t=${"T".repeat(43)}`;
const FIRST = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const workspaceList = (memberCount: number) => ({
  workspaceId: FIRST,
  workspaces: [
    { id: FIRST, name: "My workspace", role: "owner", first: true, memberCount: 1 },
    { id: WORKSPACE, name: "Studio North", role: "owner", first: false, memberCount },
  ],
});

function overview(over: Partial<WorkspaceMembersOverview> = {}): WorkspaceMembersOverview {
  return {
    workspace: { id: WORKSPACE, name: "Studio North", role: "owner" },
    plan: { id: "pro", name: "Pro" },
    seats: { members: 2, pending: 0, limit: 3 },
    members: [
      { userId: ME, name: "Ada Lovelace", email: "ada@example.test", role: "owner", joinedAt: "2026-12-01T10:00:00Z" },
      {
        userId: OTHER,
        name: "Grace Hopper",
        email: "grace@example.test",
        role: "member",
        joinedAt: "2026-12-02T10:00:00Z",
      },
    ],
    invitations: [],
    link: null,
    ...over,
  };
}

let root: Root, host: HTMLDivElement, restoreDialogs: () => void;
let routes: Map<string, (init: RequestInit) => Response>;
let calls: { url: string; init: RequestInit }[];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const button = (name: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll("button")].find(
    (node) => node.getAttribute("aria-label") === name || node.textContent?.trim() === name,
  ) as HTMLButtonElement | undefined;
async function render(props: Partial<Parameters<typeof WorkspaceMembersSection>[0]> = {}) {
  await act(async () =>
    root.render(
      createElement(WorkspaceMembersSection, {
        account: { userId: ME },
        workspace: { id: WORKSPACE, role: "owner" },
        ...props,
      }),
    ),
  );
  await act(async () => undefined);
}
async function click(node: HTMLElement | undefined) {
  expect(node).toBeDefined();
  await act(async () => node!.click());
  await act(async () => undefined);
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  restoreDialogs = installDialogMethods();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls = [];
  session.updateWorkspaces.mockClear();
  session.push.mockClear();
  routes = new Map();
  routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () => json(overview()));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      const handler = routes.get(`${init.method ?? "GET"} ${url}`);
      return handler ? handler(init) : json({ error: { code: "not_found" } }, 404);
    }),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  restoreDialogs();
  vi.unstubAllGlobals();
});

describe("members, as everyone sees them", () => {
  it("lists names, emails and roles, and counts places against the plan", async () => {
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () =>
      json(
        overview({
          seats: { members: 2, pending: 1, limit: 3 },
          invitations: [
            {
              id: INVITATION,
              email: "pending@example.test",
              createdAt: "2026-12-02T10:00:00Z",
              expiresAt: "2026-12-09T10:00:00Z",
              expired: false,
            },
          ],
        }),
      ),
    );
    await render();
    const list = host.querySelector('ul[aria-label="Members"]')!;
    expect(list.textContent).toContain("Ada Lovelace (you)");
    expect(list.textContent).toContain("ada@example.test");
    expect(list.textContent).toContain("Grace Hopper");
    expect(list.textContent).toContain("Owner");
    expect(host.querySelector('[data-testid="workspace-seats"]')?.textContent).toBe(
      "3 of 3 people on the Pro plan, including 1 pending invitation",
    );
    expect(host.querySelector('ul[aria-label="Pending invitations"]')?.textContent).toContain("pending@example.test");
    // Full, counting the pending invitation: inviting waits.
    expect(host.textContent).toContain("Every place on your plan is taken");
    expect(host.querySelector<HTMLInputElement>('input[type="email"]')!.disabled).toBe(true);
    expect(button("Create invite link")!.disabled).toBe(true);
  });

  it("shows a member no owner controls, and lets them leave", async () => {
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () =>
      json(overview({ workspace: { id: WORKSPACE, name: "Studio North", role: "member" }, invitations: null })),
    );
    routes.set(`DELETE /api/workspaces/${WORKSPACE}/members/${OTHER}`, () => json({ removed: OTHER, left: true }));
    const onLeft = vi.fn();
    await render({ account: { userId: OTHER }, workspace: { id: WORKSPACE, role: "member" }, onLeft });
    expect(host.querySelector('input[type="email"]')).toBeNull();
    expect(button("Remove Ada Lovelace")).toBeUndefined();
    expect(host.textContent).not.toContain("Invite link");
    await click(button("Leave workspace"));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Leave this workspace?");
    await click(button("Leave workspace", dialog));
    const leave = calls.find((call) => call.init.method === "DELETE")!;
    expect(leave.url).toBe(`/api/workspaces/${WORKSPACE}/members/${OTHER}`);
    expect((leave.init.headers as Record<string, string>)["X-Embel-Account"]).toBe(OTHER);
    expect(onLeft).toHaveBeenCalledWith(WORKSPACE);
  });

  it("explains that a member can't leave their only workspace, and stays", async () => {
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () =>
      json(overview({ workspace: { id: WORKSPACE, name: "Studio North", role: "member" }, invitations: null })),
    );
    routes.set(`DELETE /api/workspaces/${WORKSPACE}/members/${OTHER}`, () =>
      json({ error: { code: "last_workspace" } }, 409),
    );
    await render({ account: { userId: OTHER }, workspace: { id: WORKSPACE, role: "member" } });
    await click(button("Leave workspace"));
    await click(button("Leave workspace", document.querySelector("dialog")!));
    expect(host.textContent).toContain("You can’t leave your only workspace.");
    expect(session.push).not.toHaveBeenCalled();
    expect(session.updateWorkspaces).not.toHaveBeenCalled();
  });

  it("says plainly when members can't be loaded, with a way to retry", async () => {
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () => json({ error: { code: "internal_error" } }, 500));
    await render();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Members couldn’t be loaded.");
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () => json(overview()));
    await click(button("Try again"));
    expect(host.textContent).toContain("Grace Hopper");
  });
});

describe("the owner's controls", () => {
  it("invites by email with the person fence and reports the email as sent", async () => {
    routes.set(`POST /api/workspaces/${WORKSPACE}/invitations`, () =>
      json(
        {
          invitation: {
            id: INVITATION,
            email: "new@example.test",
            createdAt: "2026-12-02T10:00:00Z",
            expiresAt: "2026-12-09T10:00:00Z",
            expired: false,
          },
          delivery: "sent",
        },
        201,
      ),
    );
    await render();
    const input = host.querySelector<HTMLInputElement>('input[type="email"]')!;
    await type(input, "not-an-email");
    await click(button("Send invitation"));
    expect(host.textContent).toContain("Enter a valid email address");
    expect(calls.some((call) => call.init.method === "POST")).toBe(false);
    await type(input, " new@example.test ");
    await click(button("Send invitation"));
    const post = calls.find((call) => call.init.method === "POST")!;
    expect(JSON.parse(post.init.body as string)).toEqual({ email: "new@example.test" });
    expect((post.init.headers as Record<string, string>)["X-Embel-Account"]).toBe(ME);
    expect(host.textContent).toContain("Invitation sent to new@example.test.");
    expect(input.value).toBe("");
  });

  it("offers the invitation's link to copy when email isn't available", async () => {
    routes.set(`POST /api/workspaces/${WORKSPACE}/invitations`, () =>
      json(
        {
          invitation: {
            id: INVITATION,
            email: "new@example.test",
            createdAt: "2026-12-02T10:00:00Z",
            expiresAt: "2026-12-09T10:00:00Z",
            expired: false,
          },
          delivery: "unavailable",
          url: URL_WITH_TOKEN,
        },
        201,
      ),
    );
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await render();
    await type(host.querySelector<HTMLInputElement>('input[type="email"]')!, "new@example.test");
    await click(button("Send invitation"));
    expect(host.textContent).toContain("Embel can’t send email here.");
    expect(host.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe(URL_WITH_TOKEN);
    await click(button("Copy link"));
    expect(writeText).toHaveBeenCalledWith(URL_WITH_TOKEN);
    expect(host.textContent).toContain("Link copied.");
  });

  it("explains a full workspace in words, never a raw error", async () => {
    routes.set(`POST /api/workspaces/${WORKSPACE}/invitations`, () =>
      json({ error: { code: "workspace_full", message: "server words" } }, 409),
    );
    await render();
    await type(host.querySelector<HTMLInputElement>('input[type="email"]')!, "new@example.test");
    await click(button("Send invitation"));
    expect(host.textContent).toContain("Every place on this workspace’s plan is taken");
    expect(host.textContent).not.toContain("server words");
  });

  it("creates the invite link and shows it once, then only its date", async () => {
    let made = false;
    routes.set(`POST /api/workspaces/${WORKSPACE}/invitations/link`, () => {
      made = true;
      return json(
        {
          link: { id: LINK, createdAt: "2026-12-02T10:00:00Z", expiresAt: "2026-12-09T10:00:00Z", expired: false },
          url: URL_WITH_TOKEN,
        },
        201,
      );
    });
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () =>
      json(
        overview({
          link: made
            ? { id: LINK, createdAt: "2026-12-02T10:00:00Z", expiresAt: "2026-12-09T10:00:00Z", expired: false }
            : null,
        }),
      ),
    );
    await render();
    await click(button("Create invite link"));
    expect(host.querySelector<HTMLInputElement>("input[readonly]")!.value).toBe(URL_WITH_TOKEN);
    expect(button("Make a new link")).toBeDefined();
    // Another visit (a fresh mount) knows only that a link is on.
    await act(async () => root.unmount());
    root = createRoot(host);
    await render();
    expect(host.querySelector("input[readonly]")).toBeNull();
    expect(host.textContent).toContain("Embel shows a link only when it’s made");
  });

  it("after removing someone, reads the person's workspace list again (member counts)", async () => {
    routes.set(`DELETE /api/workspaces/${WORKSPACE}/members/${OTHER}`, () => json({ removed: OTHER, left: false }));
    routes.set("GET /api/workspaces", () => json(workspaceList(1)));
    await render();
    await click(button("Remove Grace Hopper"));
    await click(button("Remove", document.querySelector("dialog")!));
    expect(session.updateWorkspaces).toHaveBeenCalledWith(workspaceList(1).workspaces, undefined);
    // The list request names no workspace.
    const list = calls.find((call) => call.url === "/api/workspaces")!;
    expect(Object.keys(list.init.headers as Record<string, string>)).not.toContain("X-Embel-Workspace");
  });

  it("after leaving, moves the tab to where the person is now and opens Projects", async () => {
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () =>
      json(overview({ workspace: { id: WORKSPACE, name: "Studio North", role: "member" }, invitations: null })),
    );
    routes.set(`DELETE /api/workspaces/${WORKSPACE}/members/${OTHER}`, () => json({ removed: OTHER, left: true }));
    routes.set("GET /api/workspaces", () =>
      json({ ...workspaceList(1), workspaces: [workspaceList(1).workspaces[0]] }),
    );
    await render({ account: { userId: OTHER }, workspace: { id: WORKSPACE, role: "member" } });
    await click(button("Leave workspace"));
    await click(button("Leave workspace", document.querySelector("dialog")!));
    expect(session.updateWorkspaces).toHaveBeenCalledWith([workspaceList(1).workspaces[0]], FIRST);
    expect(session.push).toHaveBeenCalledWith("/brands");
    // The workspace left is not read again.
    expect(calls.filter((call) => call.url === `/api/workspaces/${WORKSPACE}/members`)).toHaveLength(1);
  });

  it("removes a member after confirming, and tells the panel the list changed", async () => {
    routes.set(`DELETE /api/workspaces/${WORKSPACE}/members/${OTHER}`, () => json({ removed: OTHER, left: false }));
    const onMembersChanged = vi.fn();
    await render({ onMembersChanged });
    await click(button("Remove Grace Hopper"));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Remove Grace Hopper?");
    expect(dialog.textContent).toContain("Brands and files they made stay in the workspace.");
    await click(button("Remove", dialog));
    expect(calls.some((call) => call.init.method === "DELETE" && call.url.endsWith(`/members/${OTHER}`))).toBe(true);
    expect(onMembersChanged).toHaveBeenCalled();
    expect(host.textContent).toContain("Grace Hopper was removed.");
  });

  it("cancels a pending invitation", async () => {
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () =>
      json(
        overview({
          seats: { members: 2, pending: 1, limit: 3 },
          invitations: [
            {
              id: INVITATION,
              email: "pending@example.test",
              createdAt: "2026-12-02T10:00:00Z",
              expiresAt: "2026-12-09T10:00:00Z",
              expired: false,
            },
          ],
        }),
      ),
    );
    routes.set(`DELETE /api/workspaces/${WORKSPACE}/invitations/${INVITATION}`, () => json({ revoked: INVITATION }));
    await render();
    await click(button("Cancel the invitation to pending@example.test"));
    expect(host.textContent).toContain("The invitation to pending@example.test was cancelled.");
  });

  it("on the Free plan, says the plan is for one person and links to Plans", async () => {
    routes.set(`GET /api/workspaces/${WORKSPACE}/members`, () =>
      json(
        overview({
          plan: { id: "free", name: "Free" },
          seats: { members: 1, pending: 0, limit: 1 },
          members: [overview().members[0]!],
        }),
      ),
    );
    await render();
    expect(host.querySelector('[data-testid="workspace-seats"]')?.textContent).toBe("1 of 1 person on the Free plan");
    expect(host.textContent).toContain("Your plan is for one person.");
    expect(host.querySelector<HTMLAnchorElement>('a[href="/plans"]')?.textContent).toBe("See plans");
    expect(host.textContent).not.toMatch(/\$|USD/u);
  });
});
