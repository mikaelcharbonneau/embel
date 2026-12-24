// @vitest-environment jsdom
import { existsSync } from "node:fs";
import path from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DrawingBoardPage } from "@/components/landing/drawing-board/drawing-board-page";
import { AppShell } from "@/components/workspace/app-shell";
import { formatMonthlyPrice, PLAN_CATALOG, PLAN_MAX_MEMBERS, PLAN_MONTHLY_CREDITS } from "@/domain/billing";
import { COMPLETE_BRAND_CREDITS } from "@/domain/step-credits";

const route = vi.hoisted(() => ({ pathname: "/landing/drawing-board", background: ["landing", "drawing-board"] }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => route.background,
}));

let host: HTMLDivElement, root: Root;
const render = (children: ReactNode) => act(async () => root.render(children));
const section = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!;
const words = (element: Element) => element.textContent!.replace(/\s+/g, " ");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ error: "unavailable" }, { status: 503 })),
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the Drawing board landing page", () => {
  it("lists every section where it is, and shows only pictures that exist", async () => {
    await render(<DrawingBoardPage fonts="" />);
    for (const list of host.querySelectorAll('nav[aria-label="Sections"]')) {
      const targets = [...list.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].map((link) => link.hash.slice(1));
      expect(targets).toEqual([...host.querySelectorAll("section[id]")].map(({ id }) => id));
    }
    const pictures = [...host.querySelectorAll("img")].map((picture) => picture.getAttribute("src")!);
    expect(pictures.length).toBeGreaterThan(30);
    expect(pictures.filter((picture) => !existsSync(path.join("public", picture)))).toEqual([]);
  });

  it("counts jobs, credits, prices and seats as the app does", async () => {
    await render(<DrawingBoardPage fonts="" />);
    expect(section("jobs").querySelectorAll("li")).toHaveLength(11 + 1);
    const { free, pro, studio } = PLAN_MONTHLY_CREDITS;
    const price = words(section("price"));
    expect(price).toContain(`One brand takes ${COMPLETE_BRAND_CREDITS} credits. Free gives you ${free}.`);
    expect(price).toContain(`${formatMonthlyPrice(PLAN_CATALOG.pro.monthlyPriceCents)} a month for ${pro} credits`);
    expect(price).toContain(`${formatMonthlyPrice(PLAN_CATALOG.studio.monthlyPriceCents)} for ${studio}`);
    // The ruler is to scale only while its parts add up to the free plan's credits.
    const parts = [...section("price").querySelectorAll("li")].map((part) => Number(/(\d+)$/.exec(words(part))![1]));
    expect(parts.reduce((total, part) => total + part)).toBe(free);
    expect(words(section("step-in"))).toContain(`You and ${PLAN_MAX_MEMBERS.studio - 1} others`);
  });

  it("measures the logo that is picked", async () => {
    await render(<DrawingBoardPage fonts="" />);
    const sheet = section("start").querySelector("figure")!;
    expect(words(sheet)).toContain("Logo 3 of 6932 × 583 px");
    await act(async () => sheet.querySelectorAll<HTMLInputElement>("input[type=radio]")[3]!.click());
    expect(words(sheet)).toContain("Logo 4 of 6888 × 774 px");
  });

  it("moves between the ways to step in with the arrow keys", async () => {
    await render(<DrawingBoardPage fonts="" />);
    const tabs = [...section("step-in").querySelectorAll<HTMLButtonElement>("[role=tab]")];
    const shown = () => section("step-in").querySelectorAll("[role=tabpanel]:not([hidden])");
    const press = (key: string) =>
      act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    tabs[0]!.focus();
    await press("ArrowLeft");
    expect(document.activeElement).toBe(tabs[3]);
    expect([...shown()].map((panel) => panel.getAttribute("aria-labelledby"))).toEqual([tabs[3]!.id]);
    await press("Home");
    expect(document.activeElement).toBe(tabs[0]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it("stands alone in the app, also with the sign-in dialog open over it", async () => {
    await render(<AppShell auth={null}>Page</AppShell>);
    expect(host.querySelector("#app-sidebar")).toBeNull();
    route.pathname = "/sign-in";
    await render(<AppShell auth={<p>Dialog</p>}>Page</AppShell>);
    expect(host.querySelector("#app-sidebar")).toBeNull();
    expect(words(host)).toContain("Dialog");
  });
});
