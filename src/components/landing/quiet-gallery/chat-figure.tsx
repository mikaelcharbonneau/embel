"use client";

import { useRef, useState, type ReactNode } from "react";
import styles from "./quiet-gallery.module.css";

/**
 * The AI chat's side of the comparison. Its reply is cut level with the board beside it until someone asks for the
 * rest; it is all in the page from the start.
 */
export function ChatFigure({
  title,
  text,
  more,
  children,
}: {
  title: string;
  text: string;
  more: string;
  children: ReactNode;
}) {
  const [whole, setWhole] = useState(false);
  const reply = useRef<HTMLDivElement>(null);
  return (
    <figure>
      <div ref={reply} className={styles.reply} data-whole={whole || undefined} tabIndex={-1}>
        {children}
      </div>
      <figcaption>
        <strong>{title}</strong>
        <span>{text}</span>
        {!whole && (
          <button
            type="button"
            className={styles.inlineLink}
            onClick={() => {
              setWhole(true);
              // The button goes away, so the keyboard carries on from the reply.
              reply.current?.focus({ preventScroll: true });
            }}
          >
            {more}
          </button>
        )}
      </figcaption>
    </figure>
  );
}
