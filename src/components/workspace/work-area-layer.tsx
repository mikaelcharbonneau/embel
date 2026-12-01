"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Where a dialog about the work opens. Without a host the dialog is an ordinary modal dialog over the whole window
 * (its own Escape handling applies): that is how the brand conversation opens every dialog, and it provides no host.
 * With a host the dialog opens there instead and is not modal; Escape closes the topmost one. Only the naming
 * components still accept a host; the conversation's own steps (logo concepts, creative directions) no longer use
 * this layer.
 */
export function WorkAreaLayer({
  host,
  onEscape,
  children,
}: {
  host: HTMLElement | null | undefined;
  onEscape: () => void;
  children: ReactNode;
}) {
  if (!host) return <>{children}</>;
  return createPortal(
    <div
      className="e-workspace__overlay"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onEscape();
      }}
    >
      {children}
    </div>,
    host,
  );
}
