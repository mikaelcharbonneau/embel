"use client";

import { useSyncExternalStore } from "react";

/**
 * The floating reply box (the conversation hidden beside an open panel, 1024 px and up): where it sits, how wide it
 * is and how tall its text area is at least. Positions are measured from the conversation layout's top left corner,
 * never from the window, so the box cannot reach the sidebar.
 */
export const REPLY_FLOAT = {
  minWidth: 320,
  maxWidth: 760,
  width: 520,
  /** The text area's minimum height. */
  minHeight: 24,
  maxHeight: 280,
  height: 24,
  /** One arrow-key press; with Shift, `bigStep`. */
  step: 16,
  bigStep: 64,
  /** The gap kept between the box and the layout's edges. */
  margin: 8,
} as const;
const STORAGE_KEY = "embel.workspace.reply";

export type ReplyFloatPreferences = {
  /** The conversation is hidden and the reply box floats over the panel. */
  collapsed: boolean;
  /** Null until the person moves the box: it then sits at the bottom centre, above the panel's footer. */
  x: number | null;
  y: number | null;
  width: number;
  height: number;
};
const defaults: ReplyFloatPreferences = {
  collapsed: false,
  x: null,
  y: null,
  width: REPLY_FLOAT.width,
  height: REPLY_FLOAT.height,
};

const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), max));
const position = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null);
const size = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? clamp(value, min, max) : fallback;

/** Storage may be unavailable (private windows, blocked site data); the layout then works with the defaults. */
function readPreferences(): ReplyFloatPreferences {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!parsed || typeof parsed !== "object") return defaults;
    const stored = parsed as Partial<Record<keyof ReplyFloatPreferences, unknown>>;
    return {
      collapsed: stored.collapsed === true,
      x: position(stored.x),
      y: position(stored.y),
      width: size(stored.width, defaults.width, REPLY_FLOAT.minWidth, REPLY_FLOAT.maxWidth),
      height: size(stored.height, defaults.height, REPLY_FLOAT.minHeight, REPLY_FLOAT.maxHeight),
    };
  } catch {
    return defaults;
  }
}
function writePreferences(value: ReplyFloatPreferences) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Not remembered in this browser; the layout keeps working.
  }
}

// One copy per tab, so a remounted layout agrees with what is stored.
let stored: ReplyFloatPreferences | null = null;
const listeners = new Set<() => void>();
function current() {
  stored ??= readPreferences();
  return stored;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const same = (a: ReplyFloatPreferences, b: ReplyFloatPreferences) =>
  a.collapsed === b.collapsed && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Changes the preferences. A drag updates them on every move and remembers them once, when it ends. */
export function updateReplyPreferences(
  next: (previous: ReplyFloatPreferences) => ReplyFloatPreferences,
  { remember = true }: { remember?: boolean } = {},
) {
  const previous = current();
  const value = next(previous);
  if (!same(previous, value)) {
    stored = value;
    for (const listener of [...listeners]) listener();
  }
  if (remember) writePreferences(value);
}

/** Forgets the copy read from storage (tests start each case from what storage holds). */
export function forgetReplyPreferences() {
  stored = null;
}

/** Stored preferences apply after hydration, so the server and the browser first render the same markup. */
export function useReplyPreferences() {
  return useSyncExternalStore(subscribe, current, () => defaults);
}

/** What the box is kept inside: the layout's size, the box's own height and the panel footer it should not cover
 * by default. Zero means not measured yet. */
export type ReplyFloatBounds = { width: number; height: number; boxHeight: number; footer: number };
export const unmeasured: ReplyFloatBounds = { width: 0, height: 0, boxHeight: 0, footer: 0 };

/** The width the box may have in a layout this wide: 320 to 760 px, and never wider than the layout. */
export function fitReplyWidth(width: number, bounds: ReplyFloatBounds) {
  const room = bounds.width ? bounds.width - REPLY_FLOAT.margin * 2 : REPLY_FLOAT.maxWidth;
  return clamp(width, Math.min(REPLY_FLOAT.minWidth, room), Math.min(REPLY_FLOAT.maxWidth, room));
}
export const fitReplyHeight = (height: number) => clamp(height, REPLY_FLOAT.minHeight, REPLY_FLOAT.maxHeight);

/** Where the box is drawn: the remembered place, or the bottom centre, always whole inside the layout. Before the
 * layout is measured the remembered values are used as they are. */
export function placeReply(preferences: ReplyFloatPreferences, bounds: ReplyFloatBounds) {
  const width = fitReplyWidth(preferences.width, bounds);
  const { margin } = REPLY_FLOAT;
  if (!bounds.width || !bounds.height) return { x: preferences.x ?? margin, y: preferences.y ?? margin, width };
  const maxX = Math.max(margin, bounds.width - width - margin);
  const maxY = Math.max(margin, bounds.height - bounds.boxHeight - margin);
  return {
    x: clamp(preferences.x ?? (bounds.width - width) / 2, margin, maxX),
    y: clamp(preferences.y ?? bounds.height - bounds.boxHeight - bounds.footer - margin * 2, margin, maxY),
    width,
  };
}

/** The arrow keys' change in x and y, or null for any other key. */
export function arrowStep(key: string, shift: boolean): { dx: number; dy: number } | null {
  const step = shift ? REPLY_FLOAT.bigStep : REPLY_FLOAT.step;
  if (key === "ArrowLeft") return { dx: -step, dy: 0 };
  if (key === "ArrowRight") return { dx: step, dy: 0 };
  if (key === "ArrowUp") return { dx: 0, dy: -step };
  if (key === "ArrowDown") return { dx: 0, dy: step };
  return null;
}
