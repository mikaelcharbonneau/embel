// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeyboardScrollableQuestions } from "@/components/workspace/scroll-region-access";

// jsdom has no layout: each list reports the heights this test gives it.
const heights = new WeakMap<Element, { scroll: number; client: number }>();
Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return heights.get(this)?.scroll ?? 0;
  },
});
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return heights.get(this)?.client ?? 0;
  },
});

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Dock({ disabled }: { disabled: boolean }) {
  const dock = useRef<HTMLDivElement>(null);
  useKeyboardScrollableQuestions(dock, true);
  return (
    <div ref={dock} tabIndex={-1}>
      <div className="reply-question">
        <h2 className="reply-question__title" id="question-title">
          Which logo types?
        </h2>
        <div className="reply-question__body">
          <button type="button" disabled={disabled}>
            Wordmark
          </button>
        </div>
      </div>
    </div>
  );
}

const body = () => host.querySelector<HTMLElement>(".reply-question__body")!;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));

describe("question options that scroll", () => {
  it("become one named tab stop while nothing inside can take focus, and give it back when an option can", async () => {
    act(() => root.render(<Dock disabled />));
    heights.set(body(), { scroll: 400, client: 120 });
    await settle();
    expect(body().tabIndex).toBe(0);
    expect(body().getAttribute("role")).toBe("region");
    expect(body().getAttribute("aria-labelledby")).toBe("question-title");

    act(() => root.render(<Dock disabled={false} />));
    await settle();
    expect(body().hasAttribute("tabindex")).toBe(false);
    expect(body().hasAttribute("role")).toBe(false);
    expect(body().hasAttribute("aria-labelledby")).toBe(false);
  });

  it("add no tab stop to a list that fits", async () => {
    act(() => root.render(<Dock disabled />));
    heights.set(body(), { scroll: 100, client: 120 });
    await settle();
    expect(body().hasAttribute("tabindex")).toBe(false);
  });
});
