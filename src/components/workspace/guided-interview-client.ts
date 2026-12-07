import {
  retainedCompetitorAnswerPrefix,
  guidedReplySchema,
  guidedTurnOperation,
  type GuidedReply,
  type GuidedTurn,
} from "@/domain/guided-interview";
import type { ConversationEvent } from "@/domain/conversation";
import type { ContextSnapshot } from "@/domain/projects";
import type { StrategyJob, StrategyOperation, StrategyOverview } from "@/domain/strategy-jobs";
import { strategyAllowance, type StrategyAllowance } from "./account-strategy-client";
import {
  guidedMessageContext,
  initialGuidedContext,
  nextGuidedProposal,
  recordGuidedChoice,
} from "@/domain/guided-start";

export function guidedAllowance(
  availability: StrategyOverview["availability"] | null | undefined,
  operation: StrategyOperation,
): StrategyAllowance | null {
  if (availability?.status !== "available") return null;
  return strategyAllowance(
    availability.operations.find((item) => item.operation === operation && item.interviewVersion === 1),
  );
}

/** A result is displayable only under the exact saved turn it answered. */
export function guidedTurnResult(
  jobs: readonly StrategyJob[],
  turn: GuidedTurn,
  ownerId: string,
  projectId: string,
): { job: StrategyJob; reply: GuidedReply | null } | null {
  const job = jobs.find(
    (job) =>
      job.owner_id === ownerId &&
      job.project_id === projectId &&
      job.input_revision === turn.inputRevision &&
      job.operation === guidedTurnOperation(turn),
  );
  if (!job) return null;
  const result =
    job.state === "succeeded"
      ? job.results.find((result) => {
          const reply = result.output.guidance;
          return reply?.turnId === turn.id && reply.stage === turn.stage;
        })
      : undefined;
  const parsed = guidedReplySchema.safeParse(result?.output.guidance);
  return { job, reply: parsed.success ? parsed.data : null };
}

export { initialGuidedContext };

export { guidedMessageContext, nextGuidedProposal, recordGuidedChoice };

/** Existing choice answers store the retained names in this display string.
 * Match whole saved names so punctuation inside a brand name stays intact. */
export function retainedAnswerNames(
  text: string | null | undefined,
  competitors: ContextSnapshot["competitors"],
): string[] | null {
  if (!text?.startsWith(retainedCompetitorAnswerPrefix)) return null;
  let remaining = text.slice(retainedCompetitorAnswerPrefix.length);
  const names = competitors.map((item) => item.name).sort((a, b) => b.length - a.length);
  const selected: string[] = [];
  while (remaining) {
    const name = names.find((item) => remaining === item || remaining.startsWith(item + "; "));
    if (!name) return null;
    selected.push(name);
    remaining = remaining.slice(name.length + 2);
  }
  return selected.length ? selected : null;
}

type GuidedTimelineItem =
  { kind: "user"; event: Extract<ConversationEvent, { kind: "user_message" }> } | { kind: "turn"; turn: GuidedTurn };
export function guidedTimeline(context: ContextSnapshot): GuidedTimelineItem[] {
  const messages = (context.intake.conversation ?? []).filter((event) => event.kind === "user_message");
  const items: GuidedTimelineItem[] = [];
  let cursor = -1;
  for (const turn of context.intake.guidedInterview?.turns ?? []) {
    const anchor = messages.findIndex((message) => message.id === turn.userMessageId);
    if (anchor > cursor) {
      for (const event of messages.slice(cursor + 1, anchor + 1)) items.push({ kind: "user", event });
      cursor = anchor;
    }
    items.push({ kind: "turn", turn });
  }
  for (const event of messages.slice(cursor + 1)) items.push({ kind: "user", event });
  return items;
}

// Personality replies sometimes explain how the scores are scaled ("Scores use
// independent 1–5 scales…; they are not percentage allocations."). That is how
// Embel works, not something the reader acts on, so it is left out.
const sentence = /[^.!?\n]+[.!?]*[ \t]*/gu;
const scoreWords = /\b(?:scores?|scored|scales?|scoring|ratings?|rated)\b/iu;
const aboutScale =
  /\bpercent(?:ages?)?\b|\b[01]\s*[–-]\s*(?:5|10|100)\b|\bindependent(?:ly)?\b|\bneed not total\b|\bdon[’']t (?:add up|total)\b/iu;
const scaleClause =
  /\s*(?:[—–]|--?|,|;)\s*(?:(?:they|these|scores) (?:are|aren[’']t) |and )?not (?:as )?(?:a )?percentages?(?: allocations?| splits?| shares?)?(?=\s*[.!?)]|\s*$)/giu;
export function withoutScoreScaleNote(text: string): string {
  const cleaned = text
    .replace(sentence, (part) => (scoreWords.test(part) && aboutScale.test(part) ? "" : part))
    .replace(scaleClause, "")
    .replace(/[ \t]+\n/gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return cleaned || text;
}
