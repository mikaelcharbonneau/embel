// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatReply } from "@/components/landing/quiet-gallery/chat-reply-text";
import { QuietGalleryPage } from "@/components/landing/quiet-gallery/quiet-gallery-page";
import * as words from "@/components/landing/quiet-gallery/words";
import { AppShell } from "@/components/workspace/app-shell";
import { clearLocalDrafts, DRAFT_STORAGE_KEY } from "@/components/workspace/local-drafts";
import { readPromptRecoveryState } from "@/components/workspace/prompt-recovery";
import { PLAN_MAX_MEMBERS } from "@/domain/billing";

const app = vi.hoisted(() => ({
  push: vi.fn(),
  pathname: "/landing/quiet-gallery",
  // Who is visiting. Null asks the app's own provider.
  session: null as { status: string } | null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => app.pathname,
  useRouter: () => ({ push: app.push, replace: () => undefined, prefetch: () => undefined }),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => ["landing", "quiet-gallery"],
}));
vi.mock("@/components/workspace/account-session", async (original) => {
  const real = await original<typeof import("@/components/workspace/account-session")>();
  return { ...real, useAccountSession: () => (app.session ? { session: app.session } : real.useAccountSession()) };
});
// Picture files are only known to the app's own build.
vi.mock("@/components/landing/quiet-gallery/pictures", () => {
  const picture = { src: "/picture.webp", width: 4, height: 3 };
  const crops = { wide: picture, tall: picture };
  return {
    PICTURE_QUALITY: 75,
    heroPictures: crops,
    appScreens: { strategy: crops, name: crops, logo: crops, identity: crops },
    examplePictures: new Proxy({}, { get: () => picture }),
    stepPictures: Array(5).fill(picture),
    planPictures: { free: picture, pro: picture, studio: picture },
    directionPictures: Array(3).fill(picture),
    blank: picture,
    cup: picture,
    quettleBoard: picture,
  };
});

let host: HTMLDivElement, root: Root;
const render = (children: ReactNode) => act(async () => root.render(children));
const page = () => render(<QuietGalleryPage font="" />);
const field = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;
const begin = (id: string) => act(async () => field(id).form!.querySelector("button")!.click());
const type = (id: string, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(id), value);
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
const message = (id: string) => field(id).form!.querySelector("[role=status]")!.textContent;
const kept = () => readPromptRecoveryState()?.draft;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  app.push.mockClear();
  app.pathname = "/landing/quiet-gallery";
  app.session = { status: "signed-out" };
  window.localStorage.clear();
  window.sessionStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearLocalDrafts();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the words", () => {
  /** Everything the page says itself: not what people asked for, what a brand is called or what a picture shows. */
  const said = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : value && typeof value === "object"
        ? Object.entries(value).flatMap(([key, part]) =>
            ["TEA_IDEA", "picture", "idea", "said", "id", "href"].includes(key) ? [] : said(part),
          )
        : [];

  it("stay calm: sentences under eight words, and no exclamation marks", () => {
    const sentences = said({ ...words }).flatMap((text) => text.split(/(?<=[.?])\s+/u));
    expect(sentences.length).toBeGreaterThan(80);
    expect(sentences.filter((sentence) => sentence.split(/\s+/u).length > 7 || /[!—]/u.test(sentence))).toEqual([]);
  });

  it("count what the app counts", () => {
    const numbers: Record<number, string> = { 1: "One", 7: "Seven", 26: "Twenty-six" };
    const { plans } = words.pricing;
    expect(plans.map((plan) => plan.brands)).toEqual(
      plans.map(({ id }) => `${numbers[words.wholeBrands(id)]} whole brand${id === "free" ? "" : "s"} a month.`),
    );
    expect(PLAN_MAX_MEMBERS.free).toBe(1);
    expect(words.comparison.chat.more).toBe(`Read all ${chatReply.split(/\s+/u).length} words`);
  });
});

describe("the page", () => {
  it("leads somewhere from every link and describes every picture", async () => {
    await page();
    const links = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href")!);
    const inside = links.filter((href) => href.startsWith("#") && href !== "#top").map((href) => href.slice(1));
    expect(inside.filter((id) => !document.getElementById(id))).toEqual([]);
    expect([...new Set(links.filter((href) => !href.startsWith("#")))].sort()).toEqual([
      "/help",
      "/plans",
      "/privacy",
      "/sign-in",
      "/terms",
    ]);
    const silent = [...host.querySelectorAll("img")].filter((picture) => !picture.alt);
    expect(silent.every((picture) => picture.closest("[role=img][aria-label]"))).toBe(true);
  });

  it("shows one moment of the app at a time, by mouse and by keyboard", async () => {
    await page();
    const tabs = [...host.querySelectorAll<HTMLButtonElement>("[role=tab]")];
    const open = () => [...host.querySelectorAll("[role=tabpanel][data-open]")].map((panel) => panel.id);
    const press = (key: string) =>
      act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    expect(open()).toEqual([tabs[3]!.getAttribute("aria-controls")]);
    await act(async () => tabs[1]!.click());
    expect(open()).toEqual([tabs[1]!.getAttribute("aria-controls")]);
    tabs[1]!.focus();
    await press("ArrowRight");
    expect(document.activeElement).toBe(tabs[2]);
    await press("End");
    await press("ArrowRight");
    expect(document.activeElement).toBe(tabs[0]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1, -1]);
    expect(open()).toEqual([tabs[0]!.getAttribute("aria-controls")]);
  });

  it("opens the whole chat reply in place", async () => {
    await page();
    const more = () =>
      [...host.querySelectorAll("button")].find((button) => button.textContent === words.comparison.chat.more);
    await act(async () => more()!.click());
    expect(more()).toBeUndefined();
    expect(document.activeElement!.hasAttribute("data-whole")).toBe(true);
    expect(document.activeElement!.textContent).toContain("Brand concept: OFF HOURS");
  });

  it("stands alone in the app, also with the sign-up dialog open over it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "unavailable" }, { status: 503 })),
    );
    app.pathname = "/sign-up";
    app.session = null;
    await render(<AppShell auth={<p>Dialog</p>}>Page</AppShell>);
    expect(host.querySelector("#app-sidebar")).toBeNull();
    expect(host.textContent).toContain("PageDialog");
  });
});

describe("the field", () => {
  it("asks for a sentence first", async () => {
    await page();
    await begin("idea");
    expect(message("idea")).toBe(words.field.empty);
    expect(document.activeElement).toBe(field("idea"));
    expect(app.push).not.toHaveBeenCalled();
    await type("idea", "A");
    expect(message("idea")).toBe("");
  });

  it("keeps the idea for after sign-up, and changes that idea rather than keeping a second", async () => {
    await page();
    await type("idea", "  A choir for people who can’t sing.  ");
    expect(field("begin").value).toBe("  A choir for people who can’t sing.  ");
    await begin("idea");
    expect(app.push).toHaveBeenLastCalledWith("/sign-up");
    expect(kept()?.description).toBe("A choir for people who can’t sing.");
    const { id } = kept()!;
    await type("begin", "A choir for beginners.");
    await begin("begin");
    expect(kept()).toMatchObject({ id, description: "A choir for beginners." });
    expect(JSON.stringify(kept()!.conversation)).not.toContain("can’t sing");
    expect(JSON.parse(window.localStorage.getItem(DRAFT_STORAGE_KEY)!).drafts).toHaveLength(1);
  });

  it("keeps the idea when Sign in is used instead", async () => {
    await page();
    await type("idea", "A choir for beginners.");
    document.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/sign-in"]')!.click());
    expect(kept()?.description).toBe("A choir for beginners.");
  });

  it("goes straight to Home for someone who is signed in", async () => {
    app.session = { status: "ready" };
    await page();
    expect(host.querySelector("header")!.textContent).toContain(words.openEmbel);
    await type("idea", "A choir for beginners.");
    await begin("idea");
    expect(app.push).toHaveBeenLastCalledWith("/");
  });

  it("says so once when the browser can’t keep the idea, then lets the person through", async () => {
    await page();
    await type("idea", "A choir for beginners.");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is blocked", "SecurityError");
    });
    await begin("idea");
    expect(message("idea")).toBe(words.field.notKept);
    expect(app.push).not.toHaveBeenCalled();
    await begin("idea");
    expect(app.push).toHaveBeenLastCalledWith("/sign-up");
  });
});
