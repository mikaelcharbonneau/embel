"use client";

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./quiet-gallery.module.css";
import type { MomentId } from "./words";

/**
 * The hero's product picture: plain words as tabs, and under them the app's window on a photograph. The four screens
 * are rendered on the server and stay in place, so changing tab is one cut with nothing to wait for.
 */
export function ProductTabs({
  label,
  moments,
  first,
  children,
}: {
  label: string;
  moments: readonly { id: MomentId; label: string; screen: ReactNode }[];
  first: MomentId;
  /** The photograph behind the window. */
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState<MomentId>(first);
  const keys = (event: KeyboardEvent, index: number) => {
    const count = moments.length;
    const places: Record<string, number> = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    };
    const moment = moments[places[event.key] ?? -1];
    if (!moment) return;
    event.preventDefault();
    setOpen(moment.id);
    document.getElementById(`${id}-${moment.id}`)?.focus();
  };
  return (
    <>
      <div className={styles.tabs} role="tablist" aria-label={label}>
        {moments.map((moment, index) => (
          <button
            key={moment.id}
            id={`${id}-${moment.id}`}
            type="button"
            role="tab"
            data-label={moment.label}
            aria-selected={open === moment.id}
            aria-controls={`${id}-${moment.id}-screen`}
            tabIndex={open === moment.id ? 0 : -1}
            onClick={() => setOpen(moment.id)}
            onKeyDown={(event) => keys(event, index)}
          >
            {moment.label}
          </button>
        ))}
      </div>
      <div className={styles.stage}>
        {children}
        <div className={styles.window}>
          {moments.map((moment) => (
            <div
              key={moment.id}
              id={`${id}-${moment.id}-screen`}
              role="tabpanel"
              aria-labelledby={`${id}-${moment.id}`}
              data-open={open === moment.id || undefined}
            >
              {moment.screen}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
