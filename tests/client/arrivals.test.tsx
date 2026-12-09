// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { arrivalProps, arrivalStep, playArrival, useArrivals, useArrived } from "@/components/ui/arrivals";

// docs/motion.md, "Results arriving": what arrives while the person waits animates; what was already saved, and
// what a press brings into view, is simply there. jsdom plays no animations: these tests are about which results
// are marked, and the motion itself was watched in a browser.

describe("the wave of a batch of results", () => {
  it("starts each result a little later, by gaps that shrink", () => {
    const steps = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(arrivalStep);
    expect(steps[0]).toBe(0);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]!);
    const gaps = steps.slice(1).map((step, i) => step - steps[i]!);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeLessThan(gaps[i - 1]!);
  });

  it("is no longer for a hundred results than for eight: 180 ms at 40 ms a step", () => {
    expect(arrivalStep(8)).toBe(4.5);
    expect(arrivalStep(99)).toBe(4.5);
    expect(arrivalStep(-1)).toBe(0);
  });

  it("gives a result its class and its place, and nothing to one that did not arrive", () => {
    expect(arrivalProps(undefined)).toBeNull();
    expect(arrivalProps(0)).toEqual({ className: "e-result-enter", style: { "--i": 0 } });
    expect(arrivalProps(2)?.style).toEqual({ "--i": arrivalStep(2) });
  });
});

describe("which results arrived while the person waited", () => {
  let host: HTMLDivElement;
  let root: Root;
  let latest: ReadonlyMap<string, number> = new Map();
  function List({ keys, waiting }: { keys: string[]; waiting: boolean }) {
    latest = useArrivals(keys, waiting);
    return null;
  }
  const show = (keys: string[], waiting: boolean) => act(() => root.render(<List keys={keys} waiting={waiting} />));

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("marks nothing that was there when the list was first shown", () => {
    show(["a", "b"], false);
    expect(latest.size).toBe(0);
  });

  it("marks nothing that is read after opening, with no wait on screen", () => {
    show([], false);
    show(["a", "b", "c"], false);
    expect(latest.size).toBe(0);
  });

  it("marks nothing that is read together with the news that more is coming", () => {
    show([], false);
    show(["a", "b"], true);
    expect(latest.size).toBe(0);
  });

  it("marks a batch that comes after a wait, in order", () => {
    show([], false);
    show([], true);
    show(["a", "b", "c"], true);
    expect([...latest]).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ]);
  });

  it("starts the next batch from its own first result, and counts the last batch that ends the wait", () => {
    show(["a"], true);
    show(["a", "b", "c"], true);
    expect([...latest]).toEqual([
      ["b", 0],
      ["c", 1],
    ]);
    show(["a", "b", "c", "d"], false);
    expect([...latest]).toEqual([["d", 0]]);
    show(["a", "b", "c", "d", "own"], false);
    expect(latest.size).toBe(0);
  });

  it("forgets a batch once its wave has played, so the next page of it does not play the entrance", () => {
    show([], true);
    show(["a", "b"], true);
    expect(latest.size).toBe(2);
    act(() => vi.advanceTimersByTime(1000));
    expect(latest.size).toBe(0);
  });
});

describe("one thing that arrives after a wait", () => {
  let host: HTMLDivElement;
  let root: Root;
  let arrived = false;
  function One({ present, waiting }: { present: boolean; waiting: boolean }) {
    arrived = useArrived(present, waiting);
    return null;
  }
  const show = (present: boolean, waiting: boolean) =>
    act(() => root.render(<One present={present} waiting={waiting} />));

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("is not an arrival when it is there from the start, or appears with no wait", () => {
    show(true, false);
    expect(arrived).toBe(false);
    show(false, false);
    show(true, false);
    expect(arrived).toBe(false);
  });

  it("is an arrival after a wait, stays one while it is there, and the next one needs its own wait", () => {
    show(false, false);
    show(false, true);
    show(true, false);
    expect(arrived).toBe(true);
    show(true, false);
    expect(arrived).toBe(true);
    show(false, false);
    expect(arrived).toBe(false);
    show(true, false);
    expect(arrived).toBe(false);
    show(false, true);
    show(true, false);
    expect(arrived).toBe(true);
  });
});

describe("the arrival played on an element that stays in the page", () => {
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
    Reflect.deleteProperty(HTMLElement.prototype, "getAnimations");
    document.body.replaceChildren();
  });

  it("fades and rises with the design system's values, and replaces an arrival still under way", () => {
    const element = document.createElement("section");
    element.style.setProperty("--duration-slow", "300ms");
    element.style.setProperty("--enter-shift", "4px");
    element.style.setProperty("--ease-out", "cubic-bezier(0.23, 1, 0.32, 1)");
    document.body.append(element);
    const earlier = { id: "e-arrival", cancel: vi.fn() };
    const other = { id: "", cancel: vi.fn() };
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true });
    Object.defineProperty(HTMLElement.prototype, "getAnimations", {
      value: () => [earlier, other],
      configurable: true,
    });
    playArrival(element);
    expect(earlier.cancel).toHaveBeenCalledOnce();
    expect(other.cancel).not.toHaveBeenCalled();
    expect(animate).toHaveBeenCalledWith(
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "none" },
      ],
      { id: "e-arrival", duration: 300, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    );
  });

  it("only fades under reduced motion, where the shift is 0 and the fade 120 ms", () => {
    const element = document.createElement("section");
    element.style.setProperty("--duration-slow", "120ms");
    element.style.setProperty("--enter-shift", "0px");
    document.body.append(element);
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true });
    Object.defineProperty(HTMLElement.prototype, "getAnimations", { value: () => [], configurable: true });
    playArrival(element);
    expect(animate.mock.calls[0]![0]).toEqual([
      { opacity: 0, transform: "translateY(0px)" },
      { opacity: 1, transform: "none" },
    ]);
    expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 120, easing: "ease-out" });
  });
});
