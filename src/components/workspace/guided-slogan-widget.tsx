"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice";
import type { GuidedReply } from "@/domain/guided-interview";

type SloganReply = Extract<GuidedReply, { kind: "choices" }>;
export type SloganDecision = { optionId: string } | { own: string };

export const OWN_SLOGAN_MAX = 120;

/**
 * What typed text means on the slogan step: the person's own slogan, or, when it ends with a question mark, a
 * question for Embel. A slogan longer than `OWN_SLOGAN_MAX` is refused with its reason.
 */
export function sloganTyped(text: string): { own: string } | { question: string } | { tooLong: string } | null {
  const typed = text.trim();
  if (!typed) return null;
  if (typed.endsWith("?")) return { question: typed };
  if (typed.length > OWN_SLOGAN_MAX) return { tooLong: `A slogan can be up to ${OWN_SLOGAN_MAX} characters.` };
  return { own: typed };
}

/** The suggested line an option holds, or null for an option that is not a slogan. */
export function sloganLine(reply: SloganReply, optionId: string): string | null {
  const option = reply.options.find((item) => item.id === optionId);
  return option?.stage === "slogan" ? option.payload.slogan : null;
}

/** The brand with its slogan as it would read, under Embel's message: the line typed in the reply box, or none yet. */
export function SloganPreview({ brandName, line }: { brandName: string; line: string | null }) {
  return (
    <section className="e-card guided-slogan__preview" aria-label="Preview">
      <span className="guided-slogan__name">{brandName}</span>
      <span className="guided-slogan__line" data-empty={line ? undefined : ""}>
        {line || "No slogan yet"}
      </span>
    </section>
  );
}

/**
 * Voice · Slogan (optional), attached to the reply box. Choosing a suggested line is the answer (one click); the
 * person's own line is typed in the reply box, and Send with nothing typed skips the slogan. More slogans asks Embel
 * for others.
 */
export function GuidedSlogan({
  reply,
  chosen,
  onChoose,
  disabled = false,
  onMore,
  canMore = false,
}: {
  reply: SloganReply;
  /** The option being saved, if any. */
  chosen: string | null;
  onChoose: (optionId: string) => void;
  disabled?: boolean;
  onMore?: () => void;
  canMore?: boolean;
}) {
  const id = useId();
  const slogans = reply.options.flatMap((option) =>
    option.stage === "slogan" ? [{ id: option.id, text: option.payload.slogan }] : [],
  );
  return (
    <>
      <div className="reply-question__head">
        <div className="reply-question__heading">
          <h2 className="reply-question__title" id={`${id}-title`}>
            {reply.question}
          </h2>
          <p className="reply-question__hint">Optional. Choose one, or write your own below.</p>
        </div>
      </div>
      <div className="reply-question__body">
        <ChoiceGroup legend={reply.question} hideLegend columns="list" className="guided-choices">
          {slogans.map((item) => (
            <ChoiceCard
              key={item.id}
              name={`${id}-slogan`}
              value={item.id}
              title={item.text}
              checked={chosen === item.id}
              disabled={disabled}
              onChange={(checked) => {
                if (checked) onChoose(item.id);
              }}
            />
          ))}
        </ChoiceGroup>
      </div>
      {onMore && (
        <div className="reply-question__foot">
          <Button icon="refresh-cw" disabled={disabled || !canMore} onClick={onMore}>
            More slogans
          </Button>
        </div>
      )}
    </>
  );
}
