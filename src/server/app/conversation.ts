import "server-only";
import { z } from "zod";
import {
  guidedOpenTurn,
  guidedReplySchema,
  guidedTurnOperation,
  parseGuidedInterview,
  retryGuidedTurn,
  type GuidedReply,
  type GuidedTurn,
} from "@/domain/guided-interview";
import { latestRunThoughts, thoughtSeconds, type ThoughtPart } from "@/domain/thoughts";
import { advanceAfterReply, chooseGuidedOptions, guidedMessageContext } from "@/domain/guided-start";
import type { AuthenticatedContext } from "@/server/auth/context";
import { appendProjectRevision, getProject } from "@/server/data/projects";
import { listGenerations } from "@/server/engine/runs";
import { replyFeedback } from "@/server/data/reply-feedback";
import { resumeUnstartedRuns } from "@/server/engine/start";
import { ApiError } from "@/server/http/errors";

/* The brand conversation as the iPhone app shows it (docs/iphone-app-access.md). The website assembles
   this in the browser from the project and its runs; the app gets it assembled, from the same domain code. */

type Run = Awaited<ReturnType<typeof listGenerations>>[number];
const resultSchema = z.looseObject({ guidance: z.unknown().optional() });

/** A run answers a turn only when it was asked for that turn's revision and operation. */
function turnRun(runs: readonly Run[], turn: GuidedTurn): Run | undefined {
  return runs.find((run) => run.inputRevision === turn.inputRevision && run.kind === guidedTurnOperation(turn));
}

/** Embel's reply to a turn: the verified result of its finished run, under that exact turn. */
function turnReply(run: Run | undefined, turn: GuidedTurn): GuidedReply | null {
  if (run?.status !== "succeeded") return null;
  const result = resultSchema.safeParse(run.outputs.find((output) => output.key === "result")?.output);
  const reply = guidedReplySchema.safeParse(result.success ? result.data.guidance : undefined);
  return reply.success && reply.data.turnId === turn.id && reply.data.stage === turn.stage ? reply.data : null;
}

type Item =
  | { kind: "user"; id: string; text: string }
  | {
      kind: "turn";
      id: string;
      stage: GuidedTurn["stage"];
      /** not_started: no run was asked for yet. working, failed: its run. answered: `reply` is set. */
      status: "not_started" | "working" | "failed" | "answered";
      reply: GuidedReply | null;
      /** The options the person chose under this turn, once they answered it. */
      chosenOptionIds: string[] | null;
      /** Embel's thoughts for this turn (summaries of its reasoning, plain text), once its run saved them. */
      thoughts: ThoughtPart[] | null;
      /** How long Embel worked on this turn, in whole seconds, once its run finished. */
      thoughtSeconds: number | null;
      /** This person's rating of the reply: "up", "down" or null. */
      feedback: "up" | "down" | null;
    };

export async function brandConversation(auth: AuthenticatedContext, projectId: string) {
  const project = await getProject(auth, projectId);
  // As the website's status route does, reading also starts a run that was admitted but never started.
  const runs = await listGenerations(auth, project.id, { step: "strategy" }, (rows) => resumeUnstartedRuns(auth, rows));
  const state = parseGuidedInterview(project.context);
  const ratings = await replyFeedback(auth, project.id);
  const messages = (project.context.intake.conversation ?? []).filter((event) => event.kind === "user_message");
  const items: Item[] = [];
  let cursor = -1;
  const user = (to: number) => {
    for (const event of messages.slice(cursor + 1, to)) items.push({ kind: "user", id: event.id, text: event.text });
    cursor = Math.max(cursor, to - 1);
  };
  for (const turn of state?.turns ?? []) {
    const anchor = messages.findIndex((message) => message.id === turn.userMessageId);
    if (anchor > cursor) user(anchor + 1);
    const run = turnRun(runs, turn);
    const reply = turnReply(run, turn);
    items.push({
      kind: "turn",
      id: turn.id,
      stage: turn.stage,
      status: reply
        ? "answered"
        : !run
          ? "not_started"
          : run.status === "queued" || run.status === "running"
            ? "working"
            : "failed",
      reply,
      chosenOptionIds: state?.answers.find((answer) => answer.turnId === turn.id)?.optionIds ?? null,
      thoughts: run ? (latestRunThoughts(run.outputs)?.parts ?? null) : null,
      thoughtSeconds: run ? thoughtSeconds(run.createdAt, run.finishedAt) : null,
      feedback: ratings.get(turn.id) ?? null,
    });
  }
  user(messages.length);
  const open = guidedOpenTurn(state);
  const operation = open ? guidedTurnOperation(open) : null;
  const openItem = items.find((item) => item.kind === "turn" && item.id === open?.id);
  // The options the person can still choose from: the latest reply with choices in the open step.
  // A clarification typed after it keeps that question answerable, as on the website.
  const choice = [...items]
    .reverse()
    .find(
      (item) =>
        item.kind === "turn" &&
        state?.stage !== "complete" &&
        item.stage === state?.stage &&
        item.reply?.kind === "choices" &&
        item.chosenOptionIds === null,
    );
  return {
    projectId: project.id,
    title: project.title,
    revision: project.current_revision,
    /** The interview's open step, "complete" after the last one, or null before it has started. */
    stage: state?.stage ?? null,
    items,
    /** The turn whose options the person can answer with `POST .../answers`, if any. */
    choiceTurnId: choice?.id ?? null,
    /** The turn that waits for Embel or for the person, with what the app sends to ask Embel for it. */
    open:
      open && operation && openItem?.kind === "turn"
        ? {
            turnId: open.id,
            kind: operation,
            inputRevision: open.inputRevision,
            // The website's key for this request, so the two never start the same step twice.
            idempotencyKey: `strategy.engine.v1:${project.id}:${open.inputRevision}:${operation}`,
            /** ask: start its run. wait: it is running. advance: call `POST .../advance`.
             * reply: it is the person's turn. failed: its run did not finish. */
            next:
              openItem.status === "not_started"
                ? ("ask" as const)
                : openItem.status === "working"
                  ? ("wait" as const)
                  : openItem.status === "failed"
                    ? ("failed" as const)
                    : openItem.reply?.kind === "accepted" || openItem.reply?.kind === "redirect"
                      ? ("advance" as const)
                      : ("reply" as const),
          }
        : null,
  };
}

export const answerSchema = z.strictObject({
  turnId: z.uuid(),
  optionIds: z.array(z.string().min(1).max(200)).min(1).max(20),
  expectedRevision: z.number().int().positive(),
});

/** Saves the person's choice among the options of the open turn and opens the next step. Starts no AI work. */
export async function answerBrandTurn(
  auth: AuthenticatedContext,
  projectId: string,
  input: z.infer<typeof answerSchema>,
) {
  const project = await getProject(auth, projectId);
  if (project.current_revision !== input.expectedRevision) throw new ApiError("conflict");
  const turn = parseGuidedInterview(project.context)?.turns.find((turn) => turn.id === input.turnId);
  if (!turn) throw new ApiError("conflict");
  const runs = await listGenerations(auth, project.id, { kind: guidedTurnOperation(turn) });
  const reply = turnReply(turnRun(runs, turn), turn);
  if (reply?.kind !== "choices") throw new ApiError("conflict");
  let context;
  try {
    context = chooseGuidedOptions(project.context, reply, input.optionIds, project.current_revision + 1);
  } catch {
    // The turn is no longer open, or the choice is not one of its options.
    throw new ApiError("invalid_input");
  }
  await appendProjectRevision(auth, { projectId: project.id, expectedRevision: project.current_revision, context });
  return brandConversation(auth, project.id);
}

export const messageSchema = z.strictObject({
  text: z.string().trim().min(1).max(12_000),
  expectedRevision: z.number().int().positive(),
});

/** Saves a reply the person typed (an answer in their own words, or a question) as the conversation's next
 * turn, exactly as the website's reply box does. Starts no AI work: the app then asks Embel for the open turn. */
export async function sendBrandMessage(
  auth: AuthenticatedContext,
  projectId: string,
  input: z.infer<typeof messageSchema>,
) {
  const project = await getProject(auth, projectId);
  if (project.current_revision !== input.expectedRevision) throw new ApiError("conflict");
  let context;
  try {
    context = guidedMessageContext(project.context, input.text, project.current_revision + 1);
  } catch {
    throw new ApiError("invalid_input");
  }
  await appendProjectRevision(auth, { projectId: project.id, expectedRevision: project.current_revision, context });
  return brandConversation(auth, project.id);
}

export const advanceSchema = z.strictObject({ turnId: z.uuid(), expectedRevision: z.number().int().positive() });

/** Applies Embel's reply to the open turn when it settles something by itself: an accepted answer or a
 * redirect to another step. The reply is read from the turn's own finished run. Starts no AI work. */
export async function advanceBrandTurn(
  auth: AuthenticatedContext,
  projectId: string,
  input: z.infer<typeof advanceSchema>,
) {
  const project = await getProject(auth, projectId);
  if (project.current_revision !== input.expectedRevision) throw new ApiError("conflict");
  const turn = guidedOpenTurn(parseGuidedInterview(project.context));
  if (turn?.id !== input.turnId) throw new ApiError("conflict");
  const runs = await listGenerations(auth, project.id, { kind: guidedTurnOperation(turn) });
  const reply = turnReply(turnRun(runs, turn), turn);
  if (!reply) throw new ApiError("conflict");
  let context;
  try {
    context = advanceAfterReply(project.context, turn, reply, project.current_revision + 1);
  } catch {
    throw new ApiError("invalid_input");
  }
  if (context)
    await appendProjectRevision(auth, { projectId: project.id, expectedRevision: project.current_revision, context });
  return brandConversation(auth, project.id);
}

export const retrySchema = z.strictObject({ turnId: z.uuid(), expectedRevision: z.number().int().positive() });

/** "Try again": asks Embel again for the open turn, after its reply or after its run failed, as the website's Try
 * again does. Saves the new turn only; the app then asks Embel for it (one credit, like any reply). */
export async function retryBrandTurn(
  auth: AuthenticatedContext,
  projectId: string,
  input: z.infer<typeof retrySchema>,
) {
  const project = await getProject(auth, projectId);
  if (project.current_revision !== input.expectedRevision) throw new ApiError("conflict");
  const turn = guidedOpenTurn(parseGuidedInterview(project.context));
  if (turn?.id !== input.turnId) throw new ApiError("conflict");
  const runs = await listGenerations(auth, project.id, { kind: guidedTurnOperation(turn) });
  const run = turnRun(runs, turn);
  // A run still working is not asked again; neither is one Embel never started.
  if (!run || run.status === "queued" || run.status === "running") throw new ApiError("conflict");
  let context;
  try {
    context = retryGuidedTurn(project.context, turn, project.current_revision + 1);
  } catch {
    throw new ApiError("invalid_input");
  }
  await appendProjectRevision(auth, { projectId: project.id, expectedRevision: project.current_revision, context });
  return brandConversation(auth, project.id);
}
