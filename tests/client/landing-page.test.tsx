// @vitest-environment jsdom
import { existsSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { carryIdea } from "@/components/landing/carry-idea";
import { LandingPage } from "@/components/landing/landing-page";
import { AppShell } from "@/components/workspace/app-shell";
import { readPromptRecoveryState } from "@/components/workspace/prompt-recovery";

// next/font only runs inside the Next.js compiler; plain class names stand in for the typefaces.
vi.mock("@/components/landing/landing-fonts", () => ({ landingFontClasses: "landing-fonts" }));
vi.mock("@/components/naming/name-fonts", () => ({ nameFontClasses: "name-fonts" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/welcome",
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => [],
}));

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion"),
    addEventListener() {},
    removeEventListener() {},
  }));
  window.localStorage.clear();
  window.sessionStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the landing page", () => {
  const html = () => {
    const page = document.createElement("div");
    page.innerHTML = renderToStaticMarkup(<LandingPage />);
    return page;
  };

  it("leads every item of the list, and every link inside the page, to a section that exists", () => {
    const page = html();
    const inside = [...page.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
    expect(inside.length).toBeGreaterThan(10);
    for (const link of inside)
      expect(page.querySelector(`[id="${link.getAttribute("href")!.slice(1)}"]`), link.textContent!).not.toBeNull();
  });

  it("uses only pictures that are in the repository", () => {
    const markup = renderToStaticMarkup(<LandingPage />);
    const files = new Set(markup.match(/\/landing\/[\w-]+\.(?:avif|webp)/gu));
    expect(files.size).toBeGreaterThan(40);
    for (const file of files) expect(existsSync(`public${file}`), file).toBe(true);
  });

  it("has one main heading, names every section and never skips a heading level", () => {
    const page = html();
    expect(page.querySelectorAll("h1")).toHaveLength(1);
    for (const section of page.querySelectorAll("section")) {
      const title = section.getAttribute("aria-labelledby");
      expect(page.querySelector(`[id="${title}"]`)?.textContent, section.id).toBeTruthy();
    }
    const levels = [...page.querySelectorAll("h1, h2, h3")].map((heading) => Number(heading.tagName[1]));
    levels.reduce((before, level) => {
      expect(level - before).toBeLessThanOrEqual(1);
      return level;
    }, 0);
  });

  it("says in words what each picture shows", () => {
    for (const image of html().querySelectorAll("img")) expect(image.alt.length, image.src).toBeGreaterThan(10);
  });

  it("changes its outfit with the sentence, and takes it off for a business Embel hasn't dressed", async () => {
    await act(async () => root.render(<LandingPage />));
    const word = () => host.querySelector<HTMLButtonElement>('#top [aria-haspopup="dialog"]')!;
    const status = () => host.querySelector("#top [role=status]")!.textContent;
    await act(async () => word().click());
    const cider = [...host.querySelectorAll<HTMLButtonElement>("#top [data-option]")][1]!;
    await act(async () => cider.click());
    expect(status()).toBe("Now wearing Bright Townships summer, made for Orchard Lane Cider.");
    expect(document.activeElement).toBe(word());

    await act(async () => word().click());
    const own = host.querySelector<HTMLInputElement>("#top input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(own, "a mobile dog groomer");
      own.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => own.form!.requestSubmit());
    expect(status()).toBe("Not dressed yet.");
    expect(word().textContent).toBe("a mobile dog groomer");
  });

  it("stays outside the app: no sidebar, and nobody is asked who is signed in", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await act(async () =>
      root.render(
        <AppShell auth={null}>
          <p>Only the page</p>
        </AppShell>,
      ),
    );
    expect(host.innerHTML).toBe("<p>Only the page</p>");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("a sentence the visitor made their own", () => {
  const sentence = "I’m starting a mobile dog groomer for people nearby and it should feel warm.";

  it("waits in this browser until they have signed up", async () => {
    expect(await carryIdea(sentence)).toBe(true);
    expect(readPromptRecoveryState()).toMatchObject({
      locked: false,
      draft: { description: sentence, scope: "complete_brand" },
    });
  });

  it("never stops someone from signing up when the browser can't keep it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(await carryIdea(sentence)).toBe(false);
    vi.restoreAllMocks();
  });
});
