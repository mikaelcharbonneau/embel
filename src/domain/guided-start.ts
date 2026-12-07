import { initialConversation, validateConversation } from "./conversation";
import { appendGuidedTurn, initializeGuidedInterview, withStrategyBrief } from "./guided-interview";
import {
  contextSnapshotSchema,
  createProjectInputSchema,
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
    title: "Untitled brand",
    scope: "complete_brand",
    context: initialGuidedContext(context, 1, now),
  });
}
