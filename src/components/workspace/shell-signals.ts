"use client";

import { useSyncExternalStore } from "react";

/**
 * The brand conversation tells the app shell when its side panel (names, inspiration, logo concepts, creative
 * directions) is open at desktop width, so the sidebar can narrow to make room. Nothing is persisted here.
 */
let panelOpen = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Called by the conversation layout. Call with `false` when the panel closes or the layout unmounts. */
export function setJourneyPanelOpen(open: boolean) {
  if (panelOpen === open) return;
  panelOpen = open;
  for (const listener of listeners) listener();
}

/** Read by the app shell's sidebar. Always `false` on the server. */
export function useJourneyPanelOpen() {
  return useSyncExternalStore(
    subscribe,
    () => panelOpen,
    () => false,
  );
}
