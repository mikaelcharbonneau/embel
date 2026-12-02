// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/workspace/app-shell";
import { setJourneyPanelOpen } from "@/components/workspace/shell-signals";
import { WorkspaceSettingsPanel } from "@/components/workspaces/workspace-settings-panel";
import { DEFAULT_PROFILE_VALUES } from "@/domain/account-profile";
import type { WorkspaceSummary } from "@/domain/workspaces";
import { installDialogMethods } from "../helpers/dialog-methods";
import { sessionReply } from "../helpers/session-reply";

// Workspaces, part 3 (docs/workspaces-part3-contract.md): the switcher in the sidebar, switching and creating
// workspaces, and Workspace settings, with the real account session and API client. The person's id and the
// workspace ids are all different, so code that mixes them up fails here.
const route = vi.hoisted(() => ({ pathname: "/brands", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ push: route.push, replace: route.push, prefetch: () => undefined }),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => ["brands"],
}));
vi.mock("@/components/naming/use-names-store", () => ({
  useNamesStore: () => ({ data: { ui: { tab: "assistant" } } }),
}));
vi.mock("@/components/workspace/generation-activity", () => ({ ActivityDialog: () => null }));

const PERSON = "a1a1a1a1-0000-4000-8000-0000000000a1";
const FIRST = "f1f1f1f1-0000-4000-8000-0000000000f1";
const STUDIO = "5d5d5d5d-0000-4000-8000-00000000005d";
const CREATED = "c4c4c4c4-0000-4000-8000-0000000000c4";
let workspaces: WorkspaceSummary[];
let saved: string;
let calls: { path: string; method: string; headers: Headers; body: unknown }[];
let refuseStudio: boolean;
let host: HTMLDivElement, root: Root, restoreDialogs: () => void;

const reply = () => sessionReply(PERSON, saved, workspaces);
async function fetcher(path: string, init: RequestInit = {}) {
  const method = init.method ?? "GET";
  const headers = new Headers(init.headers);
  const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
  calls.push({ path, method, headers, body });
  const named = headers.get("X-Embel-Workspace");
  if (path === "/api/session") {
    const current = named && workspaces.some((entry) => entry.id === named) ? named : saved;
    return Response.json({ ...reply(), workspaceId: current });
  }
  if (refuseStudio && named === STUDIO)
    return Response.json({ error: { code: "workspace_unavailable", message: "Gone" } }, { status: 409 });
  if (path === "/api/billing")
    return Response.json({
      billing: {
        planId: "free",
        balance: named === STUDIO ? 7 : 30,
        periodEnd: "2026-12-31T00:00:00Z",
        subscription: null,
        plans: [],
      },
    });
  if (path === "/api/account/profile")
    return Response.json({
      profile: {
        ownerId: PERSON,
        email: "fixture@example.invalid",
        revision: 1,
        updatedAt: "2026-10-20T00:00:00Z",
        values: { ...DEFAULT_PROFILE_VALUES, fullName: "Ada Fixture" },
      },
    });
  if (path === "/api/workspaces/current" && method === "PUT") {
    saved = (body as { workspaceId: string }).workspaceId;
    return Response.json({ workspaceId: saved, workspaces });
  }
  if (path === "/api/workspaces" && method === "POST") {
    const workspace = {
      id: CREATED,
      name: (body as { name: string }).name,
      role: "owner" as const,
      first: false,
      memberCount: 1,
    };
    workspaces = [...workspaces, workspace];
    saved = CREATED;
    return Response.json({ workspace, workspaceId: CREATED, workspaces }, { status: 201 });
  }
  if (path === `/api/workspaces/${STUDIO}` && method === "PATCH") {
    workspaces = workspaces.map((entry) =>
      entry.id === STUDIO ? { ...entry, name: (body as { name: string }).name } : entry,
    );
    return Response.json({ workspace: workspaces[1], workspaceId: STUDIO, workspaces });
  }
  if (path === `/api/workspaces/${STUDIO}` && method === "DELETE") {
    workspaces = workspaces.filter((entry) => entry.id !== STUDIO);
    saved = FIRST;
    return Response.json({ deleted: STUDIO, workspaceId: FIRST, workspaces });
  }
  if (path === "/api/projects")
    return Response.json({
      projects: [
        {
          id: "9a9a9a9a-0000-4000-8000-0000000009a9",
          owner_id: named,
          scope: "complete_brand",
          title: "Kestrel Analytics",
          current_revision: 1,
          created_at: "2026-11-30T00:00:00Z",
        },
      ],
    });
  throw new Error(`Unexpected fixture request ${method} ${path}`);
}

async function settle() {
  for (let attempt = 0; attempt < 30; attempt++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
}
const switcher = () => host.querySelector<HTMLButtonElement>("[data-workspace-switcher]")!;
const menuItems = () => [...host.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')];
const item = (label: string) => menuItems().find((element) => element.textContent?.includes(label))!;
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent === label)!;
const click = async (element: Element) => {
  await act(async () => (element as HTMLElement).click());
  await settle();
};
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const sentWith = (path: string) => calls.filter((call) => call.path === path).at(-1)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 1024px)",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  restoreDialogs = installDialogMethods();
  workspaces = [
    { id: FIRST, name: "Ada’s workspace", role: "owner", first: true, memberCount: 1 },
    { id: STUDIO, name: "Studio", role: "owner", first: false, memberCount: 1 },
  ];
  saved = FIRST;
  calls = [];
  refuseStudio = false;
  route.pathname = "/brands";
  route.push.mockReset();
  window.localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(fetcher));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  act(() => setJourneyPanelOpen(false));
  restoreDialogs();
  document.body.replaceChildren();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

async function renderShell(children: React.ReactNode = null) {
  await act(async () => root.render(<AppShell auth={null}>{children}</AppShell>));
  await settle();
}

describe("the workspace switcher", () => {
  it("shows the current workspace under the brand and lists the person's workspaces, the current one ticked", async () => {
    await renderShell();
    expect(switcher().getAttribute("aria-label")).toBe("Workspace: Ada’s workspace. Switch workspace");
    expect(switcher().textContent).toContain("A");
    // Under the brand row, before New brand.
    const order = [...host.querySelectorAll("header#app-sidebar a, header#app-sidebar button")];
    expect(order.indexOf(switcher())).toBeLessThan(
      order.findIndex((element) => element.textContent?.includes("New brand")),
    );
    await click(switcher());
    expect(menuItems().map((element) => element.textContent)).toEqual([
      "Ada’s workspace",
      "Studio",
      "Create workspace",
      "Workspace settings",
    ]);
    expect(item("Ada’s workspace").getAttribute("aria-checked")).toBe("true");
    expect(item("Studio").getAttribute("aria-checked")).toBe("false");
    // Every request names the workspace this tab works in.
    expect(sentWith("/api/billing").headers.get("X-Embel-Workspace")).toBe(FIRST);
  });

  it("switches: saves the choice as the person, reads the new workspace's credits and names it on requests", async () => {
    await renderShell();
    await click(switcher());
    await click(item("Studio"));
    expect(switcher().getAttribute("aria-label")).toBe("Workspace: Studio. Switch workspace");
    const put = sentWith("/api/workspaces/current");
    expect(put).toMatchObject({ method: "PUT", body: { workspaceId: STUDIO } });
    expect(put.headers.get("X-Embel-Account")).toBe(PERSON);
    expect(sentWith("/api/billing").headers.get("X-Embel-Workspace")).toBe(STUDIO);
    expect(host.textContent).toContain("7 credits left");
    expect(route.push).not.toHaveBeenCalled();
  });

  it("leaves a brand page when switching, since the brand belongs to the other workspace", async () => {
    route.pathname = "/brands/account/9a9a9a9a-0000-4000-8000-0000000009a9";
    await renderShell();
    await click(switcher());
    await click(item("Studio"));
    expect(route.push).toHaveBeenCalledWith("/");
  });

  it("shows only the initial in the icon strip, with the name as its accessible name and tooltip", async () => {
    window.localStorage.setItem("embel.sidebar", "collapsed");
    await renderShell();
    expect(host.querySelector("header#app-sidebar")?.hasAttribute("data-collapsed")).toBe(true);
    expect(switcher().getAttribute("title")).toBe("Ada’s workspace");
    expect(switcher().getAttribute("aria-label")).toContain("Ada’s workspace");
  });

  it("creates a workspace from a small dialog and opens it", async () => {
    await renderShell();
    await click(switcher());
    await click(item("Create workspace"));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Create workspace");
    type(dialog.querySelector("input")!, "Client work");
    await click(button("Create workspace"));
    const post = sentWith("/api/workspaces");
    expect(post).toMatchObject({ method: "POST", body: { name: "Client work" } });
    expect(post.headers.get("X-Embel-Account")).toBe(PERSON);
    expect(document.querySelector("dialog")).toBeNull();
    expect(switcher().getAttribute("aria-label")).toBe("Workspace: Client work. Switch workspace");
    expect(sentWith("/api/billing").headers.get("X-Embel-Workspace")).toBe(CREATED);
  });

  it("checks the session again when the server refuses the tab's workspace, and lands where the person is", async () => {
    saved = STUDIO;
    await renderShell();
    expect(switcher().getAttribute("aria-label")).toContain("Studio");
    // Removed from Studio in another tab: the server refuses it and the session moves to the saved workspace.
    workspaces = workspaces.filter((entry) => entry.id !== STUDIO);
    saved = FIRST;
    refuseStudio = true;
    window.dispatchEvent(new Event("embel:credits-changed"));
    await act(async () => window.dispatchEvent(new Event("focus")));
    await settle();
    expect(switcher().getAttribute("aria-label")).toContain("Ada’s workspace");
  });
});

describe("Workspace settings", () => {
  async function renderPanel() {
    await renderShell(<WorkspaceSettingsPanel />);
  }

  it("lets the owner rename the workspace, and keeps a place for later sections without fake content", async () => {
    saved = STUDIO;
    await renderPanel();
    const main = host.querySelector("main")!;
    expect(main.textContent).not.toMatch(/Members|Invite|Transfer|Plan/);
    const input = main.querySelector<HTMLInputElement>("input")!;
    expect(input.value).toBe("Studio");
    type(input, "Studio clients");
    await click(button("Save name"));
    const patch = sentWith(`/api/workspaces/${STUDIO}`);
    expect(patch).toMatchObject({ method: "PATCH", body: { name: "Studio clients" } });
    expect(patch.headers.get("X-Embel-Account")).toBe(PERSON);
    expect(switcher().getAttribute("aria-label")).toBe("Workspace: Studio clients. Switch workspace");
  });

  it("never offers to delete the first workspace, and shows a member the name only", async () => {
    await renderPanel();
    expect(host.querySelector("main")!.textContent).toContain("only be deleted together with your account");
    expect(button("Delete workspace")).toBeUndefined();
    await act(async () => root.unmount());
    root = createRoot(host);
    workspaces[1] = { ...workspaces[1]!, role: "member", memberCount: 3 };
    saved = STUDIO;
    await renderPanel();
    const main = host.querySelector("main")!;
    expect(main.querySelector("input")).toBeNull();
    expect(main.textContent).toContain("Only the workspace’s owner can rename it.");
    expect(main.textContent).not.toContain("Delete workspace");
  });

  it("names the brands that go before deleting, then moves the person to their first workspace", async () => {
    saved = STUDIO;
    await renderPanel();
    await click(button("Delete workspace"));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Delete Studio?");
    expect(dialog.textContent).toContain("This brand will be deleted for good:");
    expect(dialog.textContent).toContain("Kestrel Analytics");
    expect(sentWith("/api/projects").headers.get("X-Embel-Workspace")).toBe(STUDIO);
    const confirm = [...dialog.querySelectorAll("button")].find(
      (element) => element.textContent === "Delete workspace",
    )!;
    await click(confirm);
    const sent = sentWith(`/api/workspaces/${STUDIO}`);
    expect(sent.method).toBe("DELETE");
    expect(sent.headers.get("X-Embel-Account")).toBe(PERSON);
    expect(route.push).toHaveBeenCalledWith("/");
    expect(switcher().getAttribute("aria-label")).toContain("Ada’s workspace");
  });
});
