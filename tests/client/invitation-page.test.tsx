// @vitest-environment jsdom
import { sessionStandIn } from "./session-stand-in";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDialogMethods } from "../helpers/dialog-methods";

// Workspaces, part 5: the /invite page (docs/workspace-invitations.md). Fetch and the session are stubbed.
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE = "3f1c2b8e-5d4a-4c6b-9e7f-0a1b2c3d4e5f";
const TOKEN = "Inv1te_token_for_tests_only".padEnd(43, "x");
const fixture = vi.hoisted(() => ({
  status: "ready" as "ready" | "signed_out" | "checking",
  push: vi.fn(),
  refresh: vi.fn(),
  signOut: vi.fn(async () => ({ ok: true })),
  updateWorkspaces: vi.fn(),
}));
vi.mock("@/components/workspace/account-session", () => ({
  useAccountSession: () =>
    sessionStandIn({
      session:
        fixture.status === "ready"
          ? { status: "ready", userId: ME, generation: 1 }
          : { status: fixture.status, generation: 1 },
      refresh: fixture.refresh,
      signOut: fixture.signOut,
      updateWorkspaces: fixture.updateWorkspaces,
    }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: fixture.push, replace: fixture.push }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));
import { InvitationPage } from "@/components/invitations/invitation-page";
import { pendingInvitationToken } from "@/components/invitations/pending-invitation";

let root: Root, host: HTMLDivElement, restoreDialogs: () => void;
let calls: { url: string; body: unknown; headers: Record<string, string> }[];
let previewAnswer: () => Response;
let acceptAnswer: () => Response;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const preview = (over: Record<string, unknown> = {}) =>
  json({
    invitation: {
      kind: "email",
      state: "open",
      workspaceName: "Studio North",
      inviterName: "Ada Lovelace",
      sentTo: "g•••@e•••.test",
      expiresAt: "2026-12-09T10:00:00Z",
      ...over,
    },
  });
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === name);
async function render(openWorkspace?: () => void) {
  await act(async () => root.render(createElement(InvitationPage, { openWorkspace })));
  await act(async () => undefined);
  await act(async () => undefined);
}

// The clock stands still on the day this invitation was made, so its seven days never run out under the tests.
const NOW = new Date("2026-12-02T10:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  restoreDialogs = installDialogMethods();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.status = "ready";
  fixture.push.mockClear();
  fixture.updateWorkspaces.mockClear();
  fixture.refresh.mockClear();
  window.localStorage.clear();
  window.history.replaceState(null, "", `/invite#t=${TOKEN}`);
  calls = [];
  previewAnswer = () => preview();
  acceptAnswer = () => json({ workspace: { id: WORKSPACE, name: "Studio North" }, alreadyMember: false });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({
        url,
        body: JSON.parse(String(init.body ?? "null")),
        headers: init.headers as Record<string, string>,
      });
      if (url === "/api/workspaces")
        return json({
          workspaceId: WORKSPACE,
          workspaces: [{ id: WORKSPACE, name: "Studio North", role: "member", first: false, memberCount: 2 }],
        });
      return url === "/api/invitations/preview" ? previewAnswer() : acceptAnswer();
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
  vi.useRealTimers();
});

describe("/invite", () => {
  it("takes the token from the fragment, clears it from the address and asks for the preview in a POST body", async () => {
    await render();
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/invite");
    expect(calls[0]).toMatchObject({ url: "/api/invitations/preview", body: { token: TOKEN } });
    expect(calls[0]!.url).not.toContain(TOKEN);
    expect(pendingInvitationToken()).toBe(TOKEN);
    expect(host.querySelector("h1")?.textContent).toBe("Join “Studio North”");
    expect(host.textContent).toContain("Ada Lovelace invited you to join the workspace “Studio North” on Embel.");
    expect(host.textContent).toContain("This invitation is for g•••@e•••.test.");
  });

  it("signed out, offers Sign in and Create account and keeps the invitation for afterwards", async () => {
    fixture.status = "signed_out";
    await render();
    expect(host.querySelector('a[href="/sign-in"]')?.textContent).toBe("Sign in");
    expect(host.querySelector('a[href="/sign-up"]')?.textContent).toBe("Create account");
    expect(button("Accept invitation")).toBeUndefined();
    expect(pendingInvitationToken()).toBe(TOKEN);
  });

  it("comes back after sign-in without a fragment and reads the kept invitation", async () => {
    await render();
    await act(async () => root.unmount());
    root = createRoot(host);
    window.history.replaceState(null, "", "/invite");
    calls = [];
    await render();
    expect(calls[0]).toMatchObject({ url: "/api/invitations/preview", body: { token: TOKEN } });
    expect(button("Accept invitation")).toBeDefined();
  });

  it("accepts with the person fence, forgets the invitation, switches workspace and opens Projects", async () => {
    const openWorkspace = vi.fn();
    await render(openWorkspace);
    await act(async () => button("Accept invitation")!.click());
    await act(async () => undefined);
    const accept = calls.find((call) => call.url === "/api/invitations/accept")!;
    expect(accept.body).toEqual({ token: TOKEN });
    expect(accept.headers["X-Embel-Account"]).toBe(ME);
    expect(openWorkspace).toHaveBeenCalledWith({ id: WORKSPACE, name: "Studio North" });
    expect(fixture.push).toHaveBeenCalledWith("/brands");
    expect(pendingInvitationToken()).toBeNull();
  });

  it("by default reads the workspace list and moves the session into the joined workspace", async () => {
    await render();
    await act(async () => button("Accept invitation")!.click());
    await act(async () => undefined);
    expect(fixture.updateWorkspaces).toHaveBeenCalledWith(
      [{ id: WORKSPACE, name: "Studio North", role: "member", first: false, memberCount: 2 }],
      WORKSPACE,
    );
    expect(fixture.push).toHaveBeenCalledWith("/brands");
  });

  it("explains a wrong account with the masked address and offers Sign out, keeping the invitation", async () => {
    acceptAnswer = () => json({ error: { code: "invitation_wrong_email" } }, 403);
    await render();
    await act(async () => button("Accept invitation")!.click());
    await act(async () => undefined);
    expect(host.textContent).toContain(
      "This invitation was sent to g•••@e•••.test, and you’re signed in with another email address.",
    );
    expect(button("Sign out")).toBeDefined();
    expect(pendingInvitationToken()).toBe(TOKEN);
    await act(async () => button("Sign out")!.click());
    expect(fixture.signOut).toHaveBeenCalled();
  });

  it.each([
    ["expired", "This invitation has expired. Ask Ada Lovelace for a new one."],
    ["revoked", "This invitation was cancelled. Ask Ada Lovelace for a new one."],
    ["used", "This invitation has already been used."],
  ])("shows a %s invitation truthfully, without Accept, and forgets it", async (state, text) => {
    previewAnswer = () => preview({ state });
    await render();
    expect(host.textContent).toContain(text);
    expect(button("Accept invitation")).toBeUndefined();
    expect(pendingInvitationToken()).toBeNull();
  });

  it("says when the workspace is full, at preview or at accept", async () => {
    acceptAnswer = () => json({ error: { code: "workspace_full" } }, 409);
    await render();
    await act(async () => button("Accept invitation")!.click());
    await act(async () => undefined);
    expect(host.textContent).toContain("“Studio North” has no free place on its plan right now.");
    expect(button("Accept invitation")).toBeUndefined();
  });

  it("without any invitation, says so", async () => {
    window.history.replaceState(null, "", "/invite");
    await render();
    expect(host.querySelector("h1")?.textContent).toBe("No invitation here");
    expect(calls).toHaveLength(0);
  });

  it("an unknown token is not valid, and is forgotten", async () => {
    previewAnswer = () => json({ error: { code: "not_found" } }, 404);
    await render();
    expect(host.querySelector("h1")?.textContent).toBe("This invitation isn’t valid");
    expect(pendingInvitationToken()).toBeNull();
  });
});
