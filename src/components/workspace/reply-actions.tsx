"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui/button";
import { replyFeedbackListSchema, replyFeedbackResponseSchema, type ReplyRating } from "@/domain/reply-feedback";
import { boundedAccountRequest } from "./bounded-account-request";

/*
 * The small buttons under each of Embel's replies (AI Elements' Actions): Copy, Try again, and a thumbs up or
 * down saved for Embel's team (docs/chat-feedback.md).
 */

/** This person's ratings on a brand's replies, loaded once, saved as they change. A failed save puts the rating
 * back and says so. */
export function useReplyFeedback(projectId: string) {
  const [ratings, setRatings] = useState<ReadonlyMap<string, ReplyRating>>(new Map());
  const [problem, setProblem] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const controller = new AbortController();
    boundedAccountRequest(`/api/projects/${projectId}/reply-feedback`, replyFeedbackListSchema, {
      signal: controller.signal,
    })
      .then(({ ratings: saved }) => {
        if (live.current) setRatings(new Map(saved.map((item) => [item.turnId, item.rating])));
      })
      .catch(() => undefined);
    return () => {
      live.current = false;
      controller.abort();
    };
  }, [projectId]);
  const rate = useCallback(
    async (turnId: string, rating: ReplyRating | null, previous: ReplyRating | null) => {
      setProblem(null);
      const set = (value: ReplyRating | null) =>
        setRatings((current) => {
          const next = new Map(current);
          if (value) next.set(turnId, value);
          else next.delete(turnId);
          return next;
        });
      set(rating);
      try {
        const saved = await boundedAccountRequest(
          `/api/projects/${projectId}/reply-feedback`,
          replyFeedbackResponseSchema,
          { method: "PUT", body: { turnId, rating }, signal: new AbortController().signal },
        );
        if (live.current) set(saved.rating);
      } catch {
        if (!live.current) return;
        set(previous);
        setProblem("Your feedback couldn’t be saved. Try again.");
      }
    },
    [projectId],
  );
  return { ratings, rate, problem };
}

export function ReplyActions({
  text,
  rating,
  onRate,
  onRetry,
  retryDisabled = false,
}: {
  /** What Copy puts on the clipboard: the reply as the person reads it. */
  text: string;
  rating: ReplyRating | null;
  onRate: (rating: ReplyRating | null) => void;
  /** Only the latest reply of the open step can be asked again. */
  onRetry?: () => void;
  retryDisabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="e-reply-actions" role="group" aria-label="Reply actions">
      <IconButton
        size="sm"
        icon={copied ? "check" : "copy"}
        label={copied ? "Copied" : "Copy"}
        onClick={() => void copy()}
      />
      {onRetry && (
        <IconButton size="sm" icon="rotate-ccw" label="Try again" disabled={retryDisabled} onClick={onRetry} />
      )}
      <IconButton
        size="sm"
        icon="thumbs-up"
        label="Good reply"
        pressed={rating === "up"}
        onClick={() => onRate(rating === "up" ? null : "up")}
      />
      <IconButton
        size="sm"
        icon="thumbs-down"
        label="Bad reply"
        pressed={rating === "down"}
        onClick={() => onRate(rating === "down" ? null : "down")}
      />
    </div>
  );
}
