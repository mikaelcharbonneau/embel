"use client";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  inspirationCatalogStateSchema,
  resolveInspirationCatalog,
  type InspirationCatalogState,
  type InspirationOverview,
} from "@/domain/inspiration";

// The catalog as an admin last edited it (docs/admin.md), kept in this browser so the gallery
// opens already edited instead of showing the shipped catalog until the overview arrives.
// It names no account or project.
const KEY = "embel:inspiration-catalog:v1";
let remembered: InspirationCatalogState | undefined,
  loaded = false;
function recall() {
  if (loaded) return remembered;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? inspirationCatalogStateSchema.safeParse(JSON.parse(raw)) : null;
    remembered = parsed?.success ? parsed.data : undefined;
  } catch {
    remembered = undefined;
  }
  return remembered;
}
function remember(state: InspirationCatalogState | undefined) {
  loaded = true;
  remembered = state;
  try {
    if (state) window.localStorage.setItem(KEY, JSON.stringify(state));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage is optional: without it the gallery only starts from the shipped catalog.
  }
}
const subscribe = () => () => undefined;

/** The Inspiration catalog to show: the one read with the overview, or until then the one this browser saw last. */
export function useInspirationCatalog(overview: InspirationOverview | null | undefined) {
  const recalled = useSyncExternalStore(subscribe, recall, () => undefined);
  const state = overview ? overview.catalog : recalled;
  useEffect(() => {
    if (overview) remember(overview.catalog);
  }, [overview]);
  return useMemo(() => resolveInspirationCatalog(state), [state]);
}
