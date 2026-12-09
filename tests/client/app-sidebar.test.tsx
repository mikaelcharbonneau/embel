// @vitest-environment jsdom
import { act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/workspace/app-shell";
import { AppSidebar, SidebarMenuButton, useAppSidebar } from "@/components/journey/app-sidebar";
import { setJourneyPanelOpen } from "@/components/workspace/shell-signals";
import { DEFAULT_PROFILE_VALUES } from "@/domain/account-profile";
import { sessionReply } from "../helpers/session-reply";

const route = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => [],
}));
vi.mock("@/components/naming/use-names-store", () => ({
  useNamesStore: () => ({ data: { ui: { tab: "assistant" } } }),
}));
vi.mock("@/components/workspace/generation-activity", () => ({ ActivityDialog: () => null }));

const owner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
let host: HTMLDivElement, root: Root;
let desktop: boolean;
const mediaListeners = new Set<() => void>();

function setDesktop(value: boolean) {
  desktop = value;
  for (const listener of mediaListeners) listener();
}
async function render() {
  await act(async () => root.render(<AppShell auth={null}>{null}</AppShell>));
}
async function settle() {
  for (let attempt = 0; attempt < 40; attempt++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
}
const shell = () => host.querySelector<HTMLElement>(".concept-shell")!;
const sidebar = () => host.querySelector<HTMLElement>("header#app-sidebar")!;
/** What the element shows: its text without the first-paint script the sidebar carries (shell-hints.tsx). */
function shownText(element: HTMLElement) {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("script").forEach((script) => script.remove());
  return copy.textContent ?? "";
}
const content = () => host.querySelector<HTMLElement>(".workspace-main")!;
const toggle = () => sidebar().querySelector<HTMLButtonElement>("button[aria-controls='app-sidebar']")!;
const menuButton = () => host.querySelector<HTMLButtonElement>("button[aria-label='Open the menu']")!;
const link = (name: string) =>
  [...sidebar().querySelectorAll<HTMLAnchorElement>("a")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
  )!;
const credits = () => sidebar().querySelector<HTMLAnchorElement>('a[href="/plans"]')!;
const stored = () => window.localStorage.getItem("embel.sidebar");
const click = (element: Element) => act(async () => (element as HTMLElement).click());
async function press(target: Element, key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => target.dispatchEvent(event));
  return event;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  desktop = true;
  mediaListeners.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(min-width: 1024px)" ? desktop : false;
    },
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  }));
  window.localStorage.clear();
  route.pathname = "/";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/api/session") return Response.json(sessionReply(owner));
      if (path === "/api/billing")
        return Response.json({
          billing: { planId: "pro", balance: 112, periodEnd: "2026-12-01T00:00:00Z", subscription: null, plans: [] },
        });
      if (path === "/api/account/profile")
        return Response.json({
          profile: {
            ownerId: owner,
            email: "fixture@example.invalid",
            revision: 1,
            updatedAt: "2026-10-20T00:00:00Z",
            values: { ...DEFAULT_PROFILE_VALUES, fullName: "Private fixture name" },
          },
        });
      throw new Error(`Unexpected fixture request ${path}`);
    }),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  act(() => setJourneyPanelOpen(false));
  document.body.replaceChildren();
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("sidebar contents", () => {
  it("holds the mark, New brand, the main pages, Settings, the credits and the account, in that order", async () => {
    await render();
    await settle();
    const focusable = [...sidebar().querySelectorAll<HTMLElement>("a[href], button")].map(
      (element) => element.getAttribute("aria-label") ?? element.textContent,
    );
    expect(focusable).toEqual([
      "Embel home",
      "Collapse the sidebar",
      "Workspace: My workspace. Switch workspace",
      "New brand",
      "Home",
      "Projects",
      "Library",
      "Styles",
      "Settings",
      "112 credits left, Pro plan",
      "Account menu",
    ]);
    // New brand is the outlined button, not the filled one, and starts a brand from Home.
    const start = link("New brand");
    expect(start.getAttribute("href")).toBe("/");
    expect(start.classList).toContain("e-button--secondary");
    expect(start.classList).not.toContain("e-button--primary");
    expect(start.querySelector('[data-icon="plus"]')).not.toBeNull();
    // The credits row: the balance and the plan, credits only.
    expect(credits().textContent).toBe("112112 credits leftPro");
    expect(shownText(sidebar())).not.toMatch(/\$|USD/);
    expect(sidebar().querySelector('a[href="/settings"]')?.querySelector('[data-icon="settings"]')).not.toBeNull();
    // Expanded, nothing needs a tooltip: every label is on screen.
    expect(sidebar().querySelectorAll("a[title]")).toHaveLength(0);
  });

  it("marks the current page, including Settings and Plans", async () => {
    route.pathname = "/settings";
    await render();
    await settle();
    expect(link("Settings").getAttribute("aria-current")).toBe("page");
    expect(link("Home").hasAttribute("aria-current")).toBe(false);
    route.pathname = "/plans";
    await render();
    expect(credits().getAttribute("aria-current")).toBe("page");
    expect(link("Settings").hasAttribute("aria-current")).toBe(false);
    route.pathname = "/assets/brand-images";
    await render();
    expect(link("Library").getAttribute("aria-current")).toBe("page");
  });
});

describe("collapsing", () => {
  it("collapses to the icon strip by hand, keeps every name and remembers the choice in this browser", async () => {
    await render();
    await settle();
    expect(shell().dataset.sidebar).toBe("expanded");
    expect(toggle().getAttribute("aria-label")).toBe("Collapse the sidebar");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    await click(toggle());
    expect(shell().dataset.sidebar).toBe("collapsed");
    expect(sidebar().hasAttribute("data-collapsed")).toBe(true);
    expect(stored()).toBe("collapsed");
    expect(toggle().getAttribute("aria-label")).toBe("Open the sidebar");
    expect(toggle().getAttribute("title")).toBe("Open the sidebar");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    // Icons only on screen; the labels stay as accessible names and each control has a tooltip.
    for (const name of ["Home", "Projects", "Library", "Settings", "New brand"]) {
      expect(link(name).textContent).toBe(name);
      expect(link(name).getAttribute("title")).toBe(name);
    }
    expect(link("Embel home").getAttribute("title")).toBe("Embel home");
    expect(credits().getAttribute("title")).toBe("112 credits left, Pro plan");
    expect(sidebar().querySelector("[data-account-menu-trigger]")?.getAttribute("title")).toBe("Account menu");

    // A new visit starts from the stored choice.
    await act(async () => root.unmount());
    root = createRoot(host);
    await render();
    expect(shell().dataset.sidebar).toBe("collapsed");
    await click(toggle());
    expect(shell().dataset.sidebar).toBe("expanded");
    expect(stored()).toBe("expanded");
  });

  it("narrows by itself while the conversation's side panel is open, unless reopened by hand until the panel changes", async () => {
    await render();
    await settle();
    await act(async () => setJourneyPanelOpen(true));
    expect(shell().dataset.sidebar).toBe("collapsed");
    // Reopened by hand while the panel is open: it stays open, and the stored choice is untouched.
    await click(toggle());
    expect(shell().dataset.sidebar).toBe("expanded");
    expect(stored()).toBeNull();
    // The panel closes: the person's own choice applies again.
    await act(async () => setJourneyPanelOpen(false));
    expect(shell().dataset.sidebar).toBe("expanded");
    // The panel opens again: the earlier hand-made choice is over, so it narrows again.
    await act(async () => setJourneyPanelOpen(true));
    expect(shell().dataset.sidebar).toBe("collapsed");
    await act(async () => setJourneyPanelOpen(false));

    // Someone who keeps the strip collapsed gets it back after the panel, even after widening it meanwhile.
    await click(toggle());
    expect(stored()).toBe("collapsed");
    await act(async () => setJourneyPanelOpen(true));
    expect(shell().dataset.sidebar).toBe("collapsed");
    await click(toggle());
    expect(shell().dataset.sidebar).toBe("expanded");
    await act(async () => setJourneyPanelOpen(false));
    expect(shell().dataset.sidebar).toBe("collapsed");
    expect(stored()).toBe("collapsed");
  });

  it("renders expanded on the server and takes the stored choice after hydration, without a mismatch", async () => {
    window.localStorage.setItem("embel.sidebar", "collapsed");
    function Shell() {
      const sidebar = useAppSidebar("/");
      return (
        <div className="concept-shell" data-sidebar={sidebar.collapsed ? "collapsed" : "expanded"}>
          <AppSidebar
            sidebar={sidebar}
            pathname="/"
            items={[{ href: "/", label: "Home", icon: "house" }]}
            footer={null}
          />
          <div className="workspace-main" inert={sidebar.drawer}>
            <SidebarMenuButton sidebar={sidebar} />
          </div>
        </div>
      );
    }
    const html = renderToString(<Shell />);
    expect(html).toContain('data-sidebar="expanded"');
    // The first-paint script names the attribute in its own text; the header itself does not carry it.
    expect(html).not.toContain('data-collapsed="');
    const recoverable = vi.fn();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const server = document.createElement("div");
    server.innerHTML = html;
    document.body.append(server);
    let hydrated!: Root;
    await act(async () => {
      hydrated = hydrateRoot(server, <Shell />, { onRecoverableError: recoverable });
    });
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(server.querySelector<HTMLElement>(".concept-shell")!.dataset.sidebar).toBe("collapsed");
    expect(server.querySelector("header#app-sidebar")!.hasAttribute("data-collapsed")).toBe(true);
    await act(async () => hydrated.unmount());
  });

  it("keeps working for the visit when this browser won't store the choice", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    await render();
    await settle();
    expect(shell().dataset.sidebar).toBe("expanded");
    await click(toggle());
    expect(write).toHaveBeenCalledWith("embel.sidebar", "collapsed");
    expect(shell().dataset.sidebar).toBe("collapsed");
    // Storage works again: the next choice is stored and the in-memory one is dropped.
    vi.restoreAllMocks();
    await click(toggle());
    expect(stored()).toBe("expanded");
    expect(shell().dataset.sidebar).toBe("expanded");
  });
});

describe("below 1024 px", () => {
  it("opens as a drawer from Open the menu, moves focus into it and makes the page behind inert", async () => {
    desktop = false;
    // The desktop choice of the icon strip doesn't shrink the drawer.
    window.localStorage.setItem("embel.sidebar", "collapsed");
    await render();
    await settle();
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);
    expect(menuButton().getAttribute("aria-expanded")).toBe("false");
    expect(menuButton().getAttribute("title")).toBe("Open the menu");
    expect(content().hasAttribute("inert")).toBe(false);
    menuButton().focus();
    await click(menuButton());
    expect(sidebar().hasAttribute("data-drawer")).toBe(true);
    expect(shell().dataset.drawer).toBe("open");
    expect(menuButton().getAttribute("aria-expanded")).toBe("true");
    expect(content().hasAttribute("inert")).toBe(true);
    expect(toggle().getAttribute("aria-label")).toBe("Close the menu");
    expect(document.activeElement).toBe(toggle());
    // The drawer shows every label: no tooltips even when the desktop choice is the icon strip.
    expect(link("Home").hasAttribute("title")).toBe(false);

    // Escape closes it and focus goes back to the button.
    const escape = await press(link("Projects"), "Escape");
    expect(escape.defaultPrevented).toBe(true);
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);
    expect(content().hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(menuButton());
  });

  it("closes from its Close button, the scrim, a link and a wider window", async () => {
    desktop = false;
    await render();
    await settle();
    const scrim = () => sidebar().previousElementSibling as HTMLElement;

    await click(menuButton());
    await click(toggle());
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);
    expect(document.activeElement).toBe(menuButton());

    // Escape works even when a press on the drawer's empty space left focus on the page.
    await click(menuButton());
    (document.activeElement as HTMLElement).blur();
    await press(document.body, "Escape");
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);

    await click(menuButton());
    expect(scrim().getAttribute("aria-hidden")).toBe("true");
    await click(scrim());
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);

    // Following a link closes it, also for the page already shown.
    await click(menuButton());
    await act(async () => link("Home").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);
    await click(menuButton());
    route.pathname = "/brands";
    await render();
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);

    // Widening the window past the breakpoint leaves no drawer behind, and narrowing again doesn't reopen it.
    await click(menuButton());
    await act(async () => setDesktop(true));
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);
    expect(content().hasAttribute("inert")).toBe(false);
    await act(async () => setDesktop(false));
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);
  });

  it("leaves Escape inside the open account menu to the menu", async () => {
    desktop = false;
    await render();
    await settle();
    await click(menuButton());
    const trigger = sidebar().querySelector<HTMLButtonElement>("[data-account-menu-trigger]")!;
    await click(trigger);
    const firstRow = document
      .getElementById(trigger.getAttribute("aria-controls")!)!
      .querySelector('[role="menuitem"]')!;
    await press(firstRow, "Escape");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(sidebar().hasAttribute("data-drawer")).toBe(true);
    await press(trigger, "Escape");
    expect(sidebar().hasAttribute("data-drawer")).toBe(false);
  });
});

it("offers the two ways in at the bottom when signed out, named in the icon strip too", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/api/session") return Response.json({ authenticated: false });
      throw new Error(`Unexpected fixture request ${path}`);
    }),
  );
  await render();
  await settle();
  expect(link("Sign in").getAttribute("href")).toBe("/sign-in");
  expect(link("Create account").getAttribute("href")).toBe("/sign-up");
  expect(sidebar().querySelector("[data-account-menu-trigger], a[href='/settings'], a[href='/plans']")).toBeNull();
  await click(toggle());
  expect(link("Sign in").getAttribute("title")).toBe("Sign in");
  expect(link("Create account").getAttribute("title")).toBe("Create account");
});
