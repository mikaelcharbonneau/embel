// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { index, lines, names, tabs } from "@/app/landing/posters/content";
import { fitIdea } from "@/app/landing/posters/fit-idea";
import { keepIdea } from "@/app/landing/posters/start-brand";
import { AppShell } from "@/components/workspace/app-shell";
import { readPromptRecoveryState } from "@/components/workspace/prompt-recovery";

vi.mock("next/navigation", () => ({
  usePathname: () => "/landing/posters",
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => [],
}));

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

/** The widths, in em, of an idea whose letters are all alike: narrow ones 0.45 em, normal 0.65, wide 0.85. */
const idea = (letters: number) => ({ narrow: 0.45 * letters, normal: 0.65 * letters, wide: 0.85 * letters });

describe("the idea in the first poster", () => {
  const room = 1150;
  const full = 80;
  const fit = (letters: number) => fitIdea(idea(letters), room, full, [44, 34]);
  /** How long the line is at the chosen size and letter width. */
  const length = (letters: number, { size, width }: { size: number; width: number }) => {
    const { narrow, normal, wide } = idea(letters);
    const em =
      width >= 100 ? normal + ((wide - normal) * (width - 100)) / 25 : narrow + ((normal - narrow) * (width - 62)) / 38;
    return em * size;
  };

  it("sets a short idea in the widest letters", () => {
    expect(fit(6)).toEqual({ size: full, width: 125, wrap: false });
  });

  it("narrows the letters first, then makes them smaller, and fills the line each time", () => {
    const [wider, narrower, smaller] = [fit(20), fit(28), fit(45)];
    expect(wider.width).toBeGreaterThan(100);
    expect(narrower.width).toBeLessThan(100);
    expect(narrower.size).toBe(full);
    expect(smaller.width).toBe(62);
    expect(smaller.size).toBeLessThan(full);
    for (const [letters, set] of [
      [20, wider],
      [28, narrower],
      [45, smaller],
    ] as const) {
      expect(set.wrap).toBe(false);
      expect(length(letters, set)).toBeCloseTo(room, 5);
    }
  });

  it("takes several lines only when one line would be too small, and never goes under the last size", () => {
    expect(fit(110)).toMatchObject({ size: 44, wrap: true });
    expect(fit(2000)).toMatchObject({ size: 34, wrap: true });
  });
});

describe("leaving the landing page", () => {
  it("keeps the idea for Home, in this browser only", () => {
    keepIdea("  Raincoats for tall people ");
    const kept = readPromptRecoveryState(null);
    expect(kept?.draft.description).toBe("Raincoats for tall people");
    expect(kept?.draft.scope).toBe("complete_brand");
    expect(kept?.locked).toBe(false);
  });

  it("keeps nothing when no idea was typed", () => {
    keepIdea("   ");
    expect(readPromptRecoveryState(null)).toBeNull();
  });
});

it("shows a landing page without the app's sidebar and without asking for the account", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<AppShell auth={null}>A poster</AppShell>));
  expect(host.innerHTML).toBe("A poster");
  expect(request).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

describe("the words on the posters", () => {
  it("counts the names the way the copy does: a hundred, The Third Wheel at 21", () => {
    expect(new Set(names).size).toBe(100);
    expect(names.indexOf("The Third Wheel")).toBe(20);
  });

  it("keeps every line inside the letter widths the typeface has", () => {
    for (const { text, width, ink } of Object.values(lines)) {
      expect(width, text).toBeGreaterThanOrEqual(62);
      expect(width, text).toBeLessThanOrEqual(125);
      expect(ink, text).toBeGreaterThan(0);
    }
  });

  it("shows a phone four ideas to tear off, and gives every poster its own place in the bar", () => {
    expect(tabs.filter((tab) => tab?.phone)).toHaveLength(4);
    expect(new Set(index.map((poster) => poster.id)).size).toBe(index.length);
  });
});
