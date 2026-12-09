"use client";

import { createContext, useContext, useEffect, useState } from "react";

/**
 * The conversation's slots for the steps it shows (names, logo concepts, creative directions). A step component
 * renders its results as children of the panel beside the conversation and uses these hooks for the rest:
 *
 * - `useWorkspaceReply` (workspace-reply.tsx): its chips, Send and Stop in the reply box.
 * - `useWorkspaceChatSlot`: a place in the chat, under Embel's message for the step, for its own status (a progress
 *   bar, an error with its one button). Render into it with `createPortal`.
 * - `useWorkspaceQuestionSlot`: the reply box's attached question panel, for a question the step asks before it has
 *   results (the logo types). Render `reply-question__head`, `__body` and `__foot` into it with `createPortal`.
 * - `useWorkspaceResults`: says the step has results on screen, so the conversation opens its panel for them.
 * - `useWorkspaceStepSummary`: the one-line answer its folded entry shows in the chat once the step is finished.
 * - `useWorkspaceStepMessage`: the words of Embel's message for the step, which change with the step's state.
 */
export type WorkspaceStepSummary = {
  /** "Concept 1, version 2", "Editorial Soft Shapes". */
  answer: string;
  /** A small picture of the chosen result (44 px in the folded entry). */
  thumbnail?: { src: string; alt: string };
};
export type WorkspaceSummaryStep = "logo" | "directions";
type Slots = {
  chat: HTMLElement | null;
  /** The `reply-question` host attached to the reply box. Optional: without one the step keeps its question where
   * it renders it. */
  question?: HTMLElement | null;
  /** Optional: a conversation that always shows the results ignores it. `null` when the step goes away. */
  setResults?: (owner: symbol, shown: boolean | null) => void;
  setSummary: (step: WorkspaceSummaryStep, summary: WorkspaceStepSummary | null) => void;
  /** Optional: a Workspace without per-step messages ignores them. */
  setMessage?: (step: WorkspaceSummaryStep, text: string | null) => void;
};
export const WorkspaceSlotContext = createContext<Slots | null>(null);

/** The chat's slot for the step on screen, or null outside the Workspace (render nothing there). */
export function useWorkspaceChatSlot(): HTMLElement | null {
  return useContext(WorkspaceSlotContext)?.chat ?? null;
}

/** The reply box's attached question panel, or null outside the conversation (the step then renders its question
 * in place). */
export function useWorkspaceQuestionSlot(): HTMLElement | null {
  return useContext(WorkspaceSlotContext)?.question ?? null;
}

/** Tells the conversation that this step has results on screen, while the calling component is mounted and `shown`
 * is true: the conversation becomes a side chat and the results open in the panel beside it. `null` says the step
 * does not know yet (its saved results are still being read); the conversation then keeps the layout this browser
 * remembers for the brand (docs/layout-stability.md). */
export function useWorkspaceResults(shown: boolean | null = true) {
  const setResults = useContext(WorkspaceSlotContext)?.setResults;
  const [owner] = useState(() => Symbol("results"));
  useEffect(() => {
    setResults?.(owner, shown);
    return () => setResults?.(owner, null);
  }, [setResults, owner, shown]);
}

/** The same for a step that learns only later whether it has results (the names): render it once that is known.
 * Until a step has said either way, the conversation keeps the layout this browser remembers for the brand. */
export function WorkspaceResults({ shown }: { shown: boolean }) {
  useWorkspaceResults(shown);
  return null;
}

/** Publishes what the step's folded entry says once the step is finished. Null means nothing to say yet (the choice
 * is still being read): the entry keeps what it last showed. */
export function useWorkspaceStepSummary(step: WorkspaceSummaryStep, summary: WorkspaceStepSummary | null) {
  const setSummary = useContext(WorkspaceSlotContext)?.setSummary;
  const key = summary ? JSON.stringify(summary) : null;
  useEffect(() => {
    if (key) setSummary?.(step, JSON.parse(key) as WorkspaceStepSummary);
  }, [setSummary, step, key]);
}

/**
 * What Embel says about the step on screen, as its state changes ("I'm drawing six concepts…", "Concept 1 is your
 * logo…"). An empty text leaves only the message's label (an error in the chat slot says it all); null hands the
 * message back to the conversation's own words. Cleared when the step leaves the conversation.
 */
export function useWorkspaceStepMessage(step: WorkspaceSummaryStep, text: string | null) {
  const setMessage = useContext(WorkspaceSlotContext)?.setMessage;
  useEffect(() => {
    setMessage?.(step, text);
  }, [setMessage, step, text]);
  useEffect(() => () => setMessage?.(step, null), [setMessage, step]);
}

/** The thumbnail's longest side in device pixels: twice the folded entry's 44 px. */
const THUMBNAIL_PIXELS = 88;

/**
 * A small copy of a private preview (a blob URL that is released when its step leaves the conversation) as a data
 * URL, so the folded entry keeps its picture after the step is gone. `settled` is false while it is being drawn;
 * `data` is null when it cannot be drawn.
 */
export function useThumbnail(url: string | null): { settled: boolean; data: string | null } {
  const [thumbnail, setThumbnail] = useState<{ url: string; data: string | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const image = new Image();
    const settle = (data: string | null) => {
      if (!cancelled) setThumbnail({ url, data });
    };
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) return settle(null);
      const scale = Math.min(1, THUMBNAIL_PIXELS / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      try {
        const context = canvas.getContext("2d");
        if (!context) return settle(null);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        settle(canvas.toDataURL("image/png"));
      } catch {
        settle(null);
      }
    };
    image.onerror = () => settle(null);
    image.src = url;
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [url]);
  const own = thumbnail && thumbnail.url === url ? thumbnail : null;
  return { settled: Boolean(own), data: own?.data ?? null };
}

/**
 * Publishes a finished step's folded answer with a small copy of its picture. While the picture is still loading or
 * being drawn nothing new is published, so the entry keeps its last answer and picture; pass `picture: null` when
 * there is none to wait for.
 */
export function useWorkspaceStepAnswer(
  step: WorkspaceSummaryStep,
  answer: string | null,
  picture: { url: string | null; alt: string } | null,
) {
  const thumbnail = useThumbnail(answer ? (picture?.url ?? null) : null);
  const waiting = Boolean(picture && (!picture.url || !thumbnail.settled));
  useWorkspaceStepSummary(
    step,
    answer && !waiting
      ? { answer, thumbnail: thumbnail.data && picture ? { src: thumbnail.data, alt: picture.alt } : undefined }
      : null,
  );
}
