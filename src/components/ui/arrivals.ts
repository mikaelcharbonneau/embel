"use client";

import { useEffect, useState, type CSSProperties } from "react";

/*
 * Results that arrive while the person is waiting for them (docs/motion.md, "Results arriving").
 *
 * What arrives on its own animates: the options of Embel's next question, names, creative directions. What was
 * already saved when the brand was opened does not, and neither does anything a press asks for directly (Show
 * more names, a filter): it is simply there. The test is the same everywhere: was a waiting state on screen
 * before this appeared?
 */

const NONE: ReadonlyMap<string, number> = new Map();
/** The wave covers this many results; the rest of a large batch arrives with the last of them. */
const WAVE = 8;
/** The last result of the wave starts this many `stagger` steps after the first (4.5 × 40 ms = 180 ms). */
const WAVE_STEPS = 4.5;
/** Long after the wave has ended (180 ms of delays and a 300 ms fade). */
const ARRIVED_AFTER_MS = 1000;
const ARRIVAL = "e-arrival";

/**
 * How late the nth result of a batch starts, in steps of the `stagger` token. The gaps shrink (42, 37, 31, 25
 * ms…), so the group reads as one wave and not as a metronome, and a batch of a hundred takes no longer than a
 * batch of eight.
 */
export function arrivalStep(order: number): number {
  const along = Math.min(Math.max(order, 0), WAVE) / WAVE;
  return Math.round(WAVE_STEPS * (1 - (1 - along) ** 2) * 100) / 100;
}

/** The class and delay for one result of a batch (`order` from `useArrivals`); nothing when it did not arrive. */
export function arrivalProps(order: number | undefined): { className: string; style: CSSProperties } | null {
  if (order === undefined) return null;
  return { className: "e-result-enter", style: { "--i": arrivalStep(order) } as CSSProperties };
}

type Seen = { known: ReadonlySet<string>; fresh: ReadonlyMap<string, number>; waited: boolean };

/**
 * Which of `keys` arrived while the person was waiting, with each one's place in its batch (for the wave).
 * `keys` is everything there is, shown or not, so paging through what is already known is not an arrival.
 * A batch counts only when `waiting` was already true before it came: what is read from the server together
 * with the news that more is on its way was saved earlier, and is not an arrival either.
 */
export function useArrivals(keys: readonly string[], waiting: boolean): ReadonlyMap<string, number> {
  const [seen, setSeen] = useState<Seen>(() => ({ known: new Set(keys), fresh: NONE, waited: waiting }));
  useForgetArrivals(seen.fresh, () => setSeen((current) => ({ ...current, fresh: NONE })));
  const added = keys.filter((key) => !seen.known.has(key));
  if (added.length > 0) {
    const next: Seen = {
      known: new Set([...seen.known, ...added]),
      fresh: seen.waited ? new Map(added.map((key, order) => [key, order])) : NONE,
      waited: waiting,
    };
    setSeen(next);
    return next.fresh;
  }
  if (waiting && !seen.waited) setSeen({ ...seen, waited: true });
  return seen.fresh;
}
function useForgetArrivals(fresh: ReadonlyMap<string, number>, forget: () => void) {
  // Once the wave has played, the batch is ordinary content: a result of it that is shown later (the next page,
  // a filter) must not play the entrance then.
  useEffect(() => {
    if (fresh.size === 0) return;
    const timer = setTimeout(forget, ARRIVED_AFTER_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one timer per batch; `forget` only resets it
  }, [fresh]);
}

/** One thing instead of a list: true when it appeared after a wait, until it goes away again. */
export function useArrived(present: boolean, waiting: boolean): boolean {
  const [seen, setSeen] = useState(() => ({ present, arrived: false, waited: waiting }));
  if (present !== seen.present) {
    const next = { present, arrived: present && seen.waited, waited: waiting };
    setSeen(next);
    return next.arrived;
  }
  if (waiting && !seen.waited) setSeen({ ...seen, waited: true });
  return seen.arrived;
}

/**
 * Plays the arrival on an element that stays in the page while what it shows changes (the results panel): a fade
 * and a short rise, from the design system's own values, so reduced motion (no shift, 120 ms) needs no second
 * rule. Nothing is disabled while it plays.
 */
export function playArrival(element: HTMLElement) {
  if (typeof element.animate !== "function" || typeof element.getAnimations !== "function") return;
  const style = getComputedStyle(element);
  const duration = Number.parseFloat(style.getPropertyValue("--duration-slow")) || 300;
  const shift = Number.parseFloat(style.getPropertyValue("--enter-shift")) ? 8 : 0;
  // A second arrival before the first has ended replaces it; two never stack.
  for (const running of element.getAnimations()) if (running.id === ARRIVAL) running.cancel();
  element.animate(
    [
      { opacity: 0, transform: `translateY(${shift}px)` },
      { opacity: 1, transform: "none" },
    ],
    { id: ARRIVAL, duration, easing: style.getPropertyValue("--ease-out").trim() || "ease-out" },
  );
}
