"use client";

import { useSyncExternalStore } from "react";

/**
 * The brand conversation tells the app shell when its side panel (names, inspiration, logo concepts, creative
 * directions) is open at desktop width, so the sidebar can narrow to make room.
 *
 * So the page does not move when that happens (docs/layout-stability.md), this browser remembers the brands
 * whose panel was open when they were last seen. A conversation that opens with such a memory starts with the
 * narrow sidebar and its panel, before it has loaded, and keeps them until it knows what it shows. Nothing here
 * waits on a clock: on a slow connection every wait is longer than the clock allowed.
 */
let panelOpen = false;
/** The brand whose conversation has said what it shows (panel or none); `null` until one has. */
let reportedFor: string | null = null;
const listeners = new Set<() => void>();

/** Storage key of the memory: the brands whose panel was open (their id), and the finished brands whose own
 * address opens the brand kit (`kit:` and their id). `shell-hints.tsx` reads the same key before the page runs. */
export const PANEL_HINT_KEY = "embel.panels";
export const KIT_PREFIX = "kit:";
const PROJECT_PAGE = /^\/brands\/account\/([0-9a-f-]{36})(\/.*)?$/i;
const REMEMBERED = 80;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  for (const listener of listeners) listener();
}

/**
 * What a brand address shows. A brand's conversation lives at its own address with `?view=strategy`, and every step
 * address (naming, inspiration, logo, creative direction) leads there. The brand's own address without `?view=` is
 * its entry: it forwards to the brand's next step, which is the conversation until the brand is finished and the
 * brand kit from then on. The brand kit has no conversation.
 */
export type BrandAddress = { brand: string; shows: "conversation" | "entry" | "kit" };
export function brandAddress(pathname: string, search: string): BrandAddress | null {
  const match = PROJECT_PAGE.exec(pathname);
  if (!match) return null;
  const brand = match[1]!.toLowerCase();
  const rest = (match[2] ?? "").replace(/\/+$/u, "");
  if (rest) return { brand, shows: rest.startsWith("/logo/deliverables") ? "kit" : "conversation" };
  return { brand, shows: /[?&]view=strategy(?:&|$)/u.test(search) ? "conversation" : "entry" };
}

/** The brand whose side panel this address should expect, given what this browser remembers (`remembered` is the
 * stored list). The entry counts as the conversation unless the brand is known to open its brand kit. */
export function journeyPanelPage(pathname: string, search: string, remembered: readonly string[] = []) {
  const address = brandAddress(pathname, search);
  if (!address || address.shows === "kit") return null;
  if (address.shows === "entry" && remembered.includes(KIT_PREFIX + address.brand)) return null;
  return address.brand;
}

/**
 * The same, for the address being rendered. While the app moves to a new address, `pathname` is already the new one
 * but the browser's own address (and its `?view=`) is still the old one for a moment. A step address forwards to the
 * brand's own address that way, so on that address, in that moment, the conversation being left answers: the sidebar
 * does not widen and narrow again on the way.
 */
export function expectedPanelPage(
  pathname: string,
  browser: { pathname: string; search: string },
  remembered: readonly string[] = [],
) {
  if (browser.pathname === pathname) return journeyPanelPage(pathname, browser.search, remembered);
  const address = brandAddress(pathname, "");
  if (address?.shows !== "entry") return journeyPanelPage(pathname, "", remembered);
  const leaving = brandAddress(browser.pathname, browser.search);
  if (leaving?.brand === address.brand && leaving.shows === "conversation") return address.brand;
  return journeyPanelPage(pathname, "", remembered);
}

function readMemory(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(PANEL_HINT_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}
function remember(entry: string, kept: boolean) {
  try {
    const all = readMemory();
    if (all.includes(entry) === kept && (!kept || all[0] === entry)) return;
    const others = all.filter((other) => other !== entry);
    window.localStorage.setItem(
      PANEL_HINT_KEY,
      JSON.stringify(kept ? [entry, ...others].slice(0, REMEMBERED) : others),
    );
  } catch {
    // Storage is unavailable (a private window, blocked site data): nothing is remembered.
  }
}
function currentAddress() {
  return typeof window === "undefined" ? null : brandAddress(window.location.pathname, window.location.search);
}

/** Called by the conversation layout once it knows what it shows: `true` with its panel open beside the
 * conversation, `false` without one (a question, a narrow window, or the person closed the panel). */
export function setJourneyPanelOpen(open: boolean) {
  const address = currentAddress();
  if (address?.shows === "conversation") {
    remember(address.brand, open);
    reportedFor = address.brand;
  }
  panelOpen = open;
  notify();
}

/** Called when the conversation layout goes away. Leaving a conversation says nothing about its panel, so the
 * memory stays as it is. */
export function leaveJourneyPanel() {
  panelOpen = false;
  reportedFor = null;
  notify();
}

/** Called by a brand page that cannot show its brand: there will be no panel to wait for. */
export function journeyPanelUnavailable() {
  const address = currentAddress();
  if (!address || reportedFor === address.brand) return;
  reportedFor = address.brand;
  notify();
}

/** Called where a brand's own address is followed (`href` is where it leads) and on the brand kit itself, so the
 * next visit to that address knows whether a conversation is behind it. */
export function rememberBrandEntry(brand: string, href: string) {
  const [pathname = "", search = ""] = href.split("#", 1)[0]!.split("?", 2);
  const address = brandAddress(pathname, search ? `?${search}` : "");
  if (address?.brand === brand.toLowerCase()) remember(KIT_PREFIX + address.brand, address.shows === "kit");
}

/** Read by the app shell's sidebar. Always `false` on the server. */
export function useJourneyPanelOpen() {
  return useSyncExternalStore(
    subscribe,
    () => panelOpen,
    () => false,
  );
}

/**
 * Whether this is a brand page whose panel was open when it was last seen and has not said yet what it shows: the
 * sidebar starts narrow for it. Always `false` on the server; `shell-hints.tsx` applies the same rule before the
 * first paint.
 */
export function useJourneyPanelExpected(pathname: string) {
  return useSyncExternalStore(
    subscribe,
    () => {
      const remembered = readMemory();
      const page = expectedPanelPage(pathname, window.location, remembered);
      return page !== null && reportedFor !== page && remembered.includes(page);
    },
    () => false,
  );
}

/** Whether this browser saw the brand's panel open last time. The conversation lays itself out by it while it does
 * not know yet what it will show. */
export function useJourneyPanelRemembered(brand: string) {
  return useSyncExternalStore(
    subscribe,
    () => readMemory().includes(brand.toLowerCase()),
    () => false,
  );
}
