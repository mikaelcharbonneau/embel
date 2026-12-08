"use client";

import { useSyncExternalStore } from "react";
import type { StylePaletteColour } from "@/domain/custom-styles";

/**
 * Styles saved during this visit (phase 1 keeps them in this browser tab only, until saving to the account is
 * connected). Kept in sessionStorage so going back from the screen to the Styles page still shows them.
 */
export type SavedStyleCard = {
  id: string;
  name: string;
  palette: StylePaletteColour[];
  imageCount: number;
  /** A picture that survives a reload (a sample drawing or a stock photo address); null otherwise. */
  cover: string | null;
};

const KEY = "embel:styles:visit";
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: SavedStyleCard[] } = { raw: null, value: [] };
const EMPTY: SavedStyleCard[] = [];

function read(): SavedStyleCard[] {
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(KEY);
  } catch {
    return cache.value;
  }
  if (raw === cache.raw) return cache.value;
  let value: SavedStyleCard[] = [];
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) value = parsed as SavedStyleCard[];
  } catch {
    value = [];
  }
  cache = { raw, value };
  return value;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSavedStyles() {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function saveStyleForVisit(card: SavedStyleCard) {
  const next = [card, ...read().filter((item) => item.id !== card.id)];
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    cache = { raw: cache.raw, value: next };
  }
  for (const listener of listeners) listener();
}
