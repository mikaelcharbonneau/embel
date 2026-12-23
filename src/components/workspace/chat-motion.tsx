"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { thoughtDurationLabel, type ThoughtPart } from "@/domain/thoughts";

/*
 * The brand conversation's AI-chat behaviour (docs/chat-feedback.md), adapted from Vercel's AI Elements
 * patterns (Shimmer, Reasoning, Message) and styled with Embel's own CSS. Reduced motion turns every
 * animation here off: the text simply appears.
 */

/** Text that glows softly while Embel works (AI Elements' Shimmer). */
export function ShimmerText({ children }: { children: ReactNode }) {
  return <span className="e-shimmer">{children}</span>;
}

/** Whole seconds since `startedAt`, updated every second while `live`. */
function useElapsed(startedAt: string | null, live: boolean): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live || !startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live, startedAt]);
  if (!startedAt) return null;
  const started = Date.parse(startedAt);
  return Number.isFinite(started) ? Math.max(0, Math.floor((now - started) / 1000)) : null;
}

/**
 * Embel's thinking (AI Elements' Reasoning). While a reply is on its way it shows the working label, shimmering,
 * with a timer, and Embel's thoughts as they stream in (saved by the engine about once a second, read every few
 * seconds). Once the reply is there it folds to "Thought for 12 seconds", which opens to Embel's thoughts:
 * The provider's summaries of the model's reasoning, shown as plain text. A finished reply with no thoughts (older
 * replies) shows nothing.
 */
export function ThinkingPanel({
  live,
  label = "Thinking",
  statusLabel,
  startedAt = null,
  seconds = null,
  parts = null,
}: {
  live: boolean;
  label?: string;
  /** What assistive technology announces while live; the label when left out. */
  statusLabel?: string;
  startedAt?: string | null;
  seconds?: number | null;
  parts?: readonly ThoughtPart[] | null;
}) {
  const elapsed = useElapsed(startedAt, live);
  if (live)
    return (
      <div className="e-thinking e-thinking-panel" data-state="live" role="status" aria-label={statusLabel ?? label}>
        <span className="e-thinking-panel__summary">
          <ShimmerText>{label}</ShimmerText>
          {elapsed !== null && elapsed >= 2 && (
            <span className="e-thinking-panel__time" aria-hidden="true">
              {elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${String(elapsed % 60).padStart(2, "0")}s`}
            </span>
          )}
        </span>
        {parts?.length ? (
          // Thoughts arrive while Embel works; the status above is what is announced, not each thought.
          <div className="e-thinking-panel__body" aria-hidden="true">
            {parts.map((part, index) => (
              <p key={index}>
                {part.title && <strong>{part.title}. </strong>}
                {part.text}
              </p>
            ))}
          </div>
        ) : null}
      </div>
    );
  if (!parts?.length) return null;
  return (
    <details className="e-thinking-panel" data-state="done">
      <summary className="e-thinking-panel__summary">
        <Icon name="chevron-right" size="sm" className="e-thinking-panel__chevron" />
        <span>{thoughtDurationLabel(seconds)}</span>
      </summary>
      <div className="e-thinking-panel__body">
        {parts.map((part, index) => (
          <p key={index}>
            {part.title && <strong>{part.title}. </strong>}
            {part.text}
          </p>
        ))}
      </div>
    </details>
  );
}

/** Splits a reply into words that fade in one after another (AI Elements' Message, smooth reveal). The whole reveal
 * takes at most about 1.6 s, however long the reply. With `animate` off the text shows at once. */
export function RevealText({ text, animate }: { text: string; animate: boolean }) {
  if (!animate) return <>{text}</>;
  const words = text.split(/(\s+)/u);
  const count = words.filter((word) => word.trim()).length || 1;
  const step = Math.min(32, 1600 / count);
  let index = 0;
  return (
    <span className="e-reveal">
      {words.map((word, key) =>
        word.trim() ? (
          <span
            key={key}
            className="e-reveal__word"
            style={{ "--reveal-delay": `${Math.round(index++ * step)}ms` } as CSSProperties}
          >
            {word}
          </span>
        ) : (
          word
        ),
      )}
    </span>
  );
}

/** A reply that finished this recently arrived while the person watched: it is revealed word by word. */
export const REVEAL_WINDOW_MS = 20_000;
export function arrivedJustNow(finishedAt: string | null | undefined, now = Date.now()): boolean {
  if (!finishedAt) return false;
  const finished = Date.parse(finishedAt);
  return Number.isFinite(finished) && now - finished >= -5_000 && now - finished < REVEAL_WINDOW_MS;
}
