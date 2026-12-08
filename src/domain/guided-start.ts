import { initialConversation, validateConversation } from "./conversation";
import {
  appendGuidedTurn,
  confirmGuidedSelection,
  FINISHED_MESSAGE_STAGE,
  initializeGuidedInterview,
  revisitGuidedStage,
  withStrategyBrief,
  type GuidedReply,
  type GuidedStage,
} from "./guided-interview";
import {
  contextSnapshotSchema,
  createProjectInputSchema,
  UNTITLED_BRAND_TITLE,
  type ContextSnapshot,
  type CreateProjectInput,
} from "./projects";

/* How a brand's guided interview starts. Shared by the website (Home and the project page) and the
   iPhone app's start route, so both save exactly the same first turn. */

export function addUserMessage(context: ContextSnapshot, text: string, now: string) {
  const event = { id: crypto.randomUUID(), kind: "user_message" as const, text: text.trim(), createdAt: now };
  return {
    event,
    context: contextSnapshotSchema.parse({
      ...context,
      intake: {
        ...context.intake,
        conversation: validateConversation([...(context.intake.conversation ?? []), event]),
      },
    }),
  };
}

export function initialGuidedContext(
  context: ContextSnapshot,
  revision: number,
  now = new Date().toISOString(),
): ContextSnapshot {
  let next = initializeGuidedInterview(context);
  const stage = next.intake.guidedInterview!.stage;
  if (stage === "complete") return next;
  let message = [...(next.intake.conversation ?? [])].reverse().find((event) => event.kind === "user_message");
  if (!message) {
    // Clicking Start research explicitly submits this existing brief; it is not
    // fabricated assistant history or a backdated historical user exchange.
    const submitted = addUserMessage(next, next.description, now);
    next = submitted.context;
    message = submitted.event;
  }
  // Research starts from the saved brief; if that is not the first message, the conversation records it.
  if (stage === "competitors") next = withStrategyBrief(next);
  return appendGuidedTurn(next, {
    id: crypto.randomUUID(),
    stage,
    purpose: stage === "competitors" ? "research" : "propose",
    userMessageId: message.id,
    inputRevision: revision,
  });
}

/**
 * A new brand from a single prompt, as the website's Home saves it when competitor research can start: the
 * prompt is the brief and the first message, and the interview's first turn (competitor research) waits for
 * its reply at revision 1. Used by the iPhone app; a test keeps it equal to the website's own path.
 */
export function promptProjectInput(prompt: string, now = new Date().toISOString()): CreateProjectInput {
  const description = prompt.trim();
  const context = contextSnapshotSchema.parse({
    description,
    intake: { step: "competitors", example: false, conversation: initialConversation(description, now) },
  });
  return createProjectInputSchema.parse({
    title: UNTITLED_BRAND_TITLE,
    scope: "complete_brand",
    context: initialGuidedContext(context, 1, now),
  });
}

export function nextGuidedProposal(
  context: ContextSnapshot,
  revision: number,
  userMessageId: string | null,
): ContextSnapshot {
  const state = context.intake.guidedInterview;
  // The optional slogan is proposed for the chosen name, so it waits for one.
  if (!state || state.stage === "complete" || (state.stage === "slogan" && !context.selectedName)) return context;
  return appendGuidedTurn(context, {
    id: crypto.randomUUID(),
    userMessageId,
    stage: state.stage,
    purpose: "propose",
    inputRevision: revision,
  });
}

export function recordGuidedChoice(
  context: ContextSnapshot,
  reply: Extract<GuidedReply, { kind: "choices" }>,
  selectedIds: readonly string[],
  now: string,
  retainedCompetitorIds: readonly string[] = [],
) {
  const labels = [
    ...selectedIds.map((id) => reply.options.find((option) => option.id === id)?.label),
    ...retainedCompetitorIds.map((id) => context.competitors.find((item) => item.id === id)?.name),
  ].filter(Boolean);
  const submitted = addUserMessage(context, labels.join("; "), now);
  return { context: submitted.context, messageId: submitted.event.id };
}

/**
 * An answer chosen from Embel's options, saved as the website's Send saves it: the decision is confirmed,
 * the chosen labels become the person's message, and the next step's proposal waits at `revision`.
 * Used by the iPhone app's answer route.
 */
export function chooseGuidedOptions(
  context: ContextSnapshot,
  reply: Extract<GuidedReply, { kind: "choices" }>,
  optionIds: readonly string[],
  revision: number,
  now = new Date().toISOString(),
): ContextSnapshot {
  const confirmed = confirmGuidedSelection(context, { turnId: reply.turnId, reply, optionIds: [...optionIds], now });
  const chosen = recordGuidedChoice(confirmed, reply, optionIds, now);
  return nextGuidedProposal(chosen.context, revision, chosen.messageId);
}

export function guidedMessageContext(
  context: ContextSnapshot,
  text: string,
  revision: number,
  now = new Date().toISOString(),
): ContextSnapshot {
  const submitted = addUserMessage(context, text, now);
  let next = initializeGuidedInterview(submitted.context);
  const state = next.intake.guidedInterview!;
  // On a finished interview the message is a question or comment: the stage stays complete, so no finished
  // step closes and no answer is reopened (docs/state-machines.md, J4). Answers change through "Change answer".
  const stage: GuidedStage = state.stage === "complete" ? FINISHED_MESSAGE_STAGE : state.stage;
  const first = state.turns.length === 0;
  if (first && stage === "competitors") next = withStrategyBrief(next);
  return appendGuidedTurn(next, {
    id: crypto.randomUUID(),
    userMessageId: submitted.event.id,
    stage,
    purpose: first && stage === "competitors" ? "research" : "message",
    inputRevision: revision,
  });
}

/**
 * What the conversation does by itself once Embel has replied to a typed message, as the website's
 * project page does: an accepted answer is confirmed and the next step's proposal opened; a redirect
 * reopens the step Embel pointed to. Null when the reply needs nothing saved (a question, an answer,
 * or options to choose from). Used by the iPhone app's advance route.
 */
export function advanceAfterReply(
  context: ContextSnapshot,
  turn: { id: string; userMessageId: string | null },
  reply: GuidedReply,
  revision: number,
  now = new Date().toISOString(),
): ContextSnapshot | null {
  if (reply.kind === "accepted")
    return nextGuidedProposal(
      confirmGuidedSelection(context, { turnId: turn.id, reply, now }),
      revision,
      turn.userMessageId,
    );
  if (reply.kind === "redirect")
    return appendGuidedTurn(revisitGuidedStage(context, reply.targetStage), {
      id: crypto.randomUUID(),
      userMessageId: turn.userMessageId,
      stage: reply.targetStage,
      purpose: reply.targetStage === "competitors" ? "research" : "propose",
      inputRevision: revision,
    });
  return null;
}
