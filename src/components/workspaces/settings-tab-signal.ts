import { useSyncExternalStore } from "react";

/** Asks Settings to show one of its tabs ("Workspace settings" in the switcher). Settings opens on Account
 * otherwise; a request made before Settings mounts is read when it does. */
type Request = { tab: string; serial: number };
let latest: Request | null = null;
let serial = 0;
const listeners = new Set<() => void>();

export function openSettingsTab(tab: string) {
  latest = { tab, serial: ++serial };
  for (const listener of listeners) listener();
}

/** Settings has shown the requested tab: a later visit opens on Account again. */
export function settingsTabShown(serialShown: number) {
  if (latest?.serial !== serialShown) return;
  latest = null;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The latest tab request, or null. Compare its `serial` to tell a new request from one already handled. */
export function useSettingsTabRequest() {
  return useSyncExternalStore(
    subscribe,
    () => latest,
    () => null,
  );
}
