import { getWorkflowMetadata, sleep } from "workflow";
import { usesClaude } from "../server/engine/run-model";
import { runStopDecision } from "../server/engine/stop-check";
import type { BriefFileNotes } from "../domain/brief-files";
import type { LiveThoughtText } from "../domain/thoughts";
import type { AttemptResult, Correction, PreparedStrategy } from "../server/engine/strategy-run";
import { pollFileReading, settleFileReading, startFileReading, stopFileReading } from "./brief-files-steps";
import { checkRun, claimRun, finishRun, type ClaimedRun } from "./engine-steps";
import {
  askClaudeForStrategy,
  createStrategyResponse,
  pollStrategyResponse,
  prepareStrategy,
  settleClaudeStrategy,
  settleStrategyResponse,
  stopStrategyResponse,
  watchStrategyResponse,
} from "./strategy-steps";

/** One paid attempt, plus one corrective re-prompt when the reply was unusable. */
const MAX_ATTEMPTS = 2;
/** Seconds between lookups: quick at first, then every 5 s, for at most 10 minutes. */
const POLL_DELAYS = [2, 3, 4, ...Array.from({ length: 118 }, () => 5)];
/** Reading attached files: the same rhythm, for at most 3 minutes. */
const FILE_POLL_DELAYS = [2, 3, 4, ...Array.from({ length: 34 }, () => 5)];

/** Sends of one Claude request while Anthropic is busy, with the waits between them in seconds. */
const CLAUDE_WAITS = [2, 4];

/** Runs one Strategy operation (kinds strategy.*) on OpenAI background mode, or on the Claude model
 * the person chose (docs/ai-models.md). */
export async function strategyGeneration(runId: string) {
  "use workflow";
  const { workflowRunId } = getWorkflowMetadata();
  const run = await claimRun(runId, workflowRunId);
  if (run.status !== "running") return { status: run.status };
  try {
    const prepared = await prepareStrategy(run, await readAttachedFiles(run));
    let correction: Correction | null = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      // No paid call starts after a cancel or while the engine is paused.
      const stop = runStopDecision(await checkRun(runId));
      if (stop.action === "quit") return { status: stop.status };
      if (stop.action === "cancel") return await finishRun(runId, "cancelled", stop.code);
      const result: AttemptResult = usesClaude(run.input)
        ? await askClaude(run, prepared, attempt, correction)
        : await followResponse(run, (await createStrategyResponse(prepared, attempt, correction)).responseId, attempt);
      if (result.state === "succeeded") return await finishRun(runId, "succeeded", null);
      if (result.state === "stopped") return await finishRun(runId, "cancelled", result.code);
      if (!result.correctable || attempt === MAX_ATTEMPTS) return await finishRun(runId, "failed", result.code);
      correction = { code: result.code, previousText: result.previousText };
    }
    return await finishRun(runId, "failed", "generation_failed");
  } catch (error) {
    // A failed run returns its credits. Codes come from FatalError messages.
    const message = error instanceof Error ? error.message : "";
    await finishRun(runId, "failed", /^[a-z_]{1,64}$/u.test(message) ? message : "generation_failed");
    throw error;
  }
}

/** One Claude attempt: a step that sends the request and reads the whole reply, then a step that checks and
 * saves it. A busy provider gets the same request again under a new send number. */
async function askClaude(
  run: ClaimedRun,
  prepared: PreparedStrategy,
  attempt: number,
  correction: Correction | null,
): Promise<AttemptResult> {
  for (let send = 1; send <= CLAUDE_WAITS.length + 1; send++) {
    const sent = await askClaudeForStrategy(run, prepared, attempt, send, correction);
    if (sent.state === "answered") return settleClaudeStrategy(run, sent.reply, attempt);
    if (sent.state === "ended") return sent.result;
    const wait = CLAUDE_WAITS[send - 1];
    if (wait) await sleep(sent.retryAfterMs ?? wait * 1000);
  }
  return { state: "failed", code: "provider_unavailable", correctable: false, previousText: null };
}

/** Each watch over the live events lasts at most 50 s; together at most 10 minutes, as polling. */
const WATCH_BUDGET_MS = 50_000;
const MAX_WATCHES = 12;

/** Follows the response through its live events, saving Embel's thoughts as they come; falls back to polling when
 * the events can't be read. Either way the result is read by id once the response ends. */
async function followResponse(run: ClaimedRun, responseId: string, attempt: number) {
  let from: { cursor: number; texts: LiveThoughtText[] } = { cursor: -1, texts: [] };
  for (let watch = 0; watch < MAX_WATCHES; watch++) {
    const watched = await watchStrategyResponse(run.id, responseId, attempt, from, WATCH_BUDGET_MS);
    if (watched.state === "terminal") return settleStrategyResponse(run, responseId, attempt);
    if (watched.state === "stop") return stopStrategyResponse(run, responseId, attempt, watched.code);
    // Events that can't be read, or a stream that ends with nothing new: follow by polling for the time left.
    if (watched.state === "unavailable" || watched.cursor === from.cursor)
      return pollResponse(run, responseId, attempt, POLL_DELAYS.length - watch * 10);
    from = { cursor: watched.cursor, texts: watched.texts };
  }
  return stopStrategyResponse(run, responseId, attempt, "provider_timeout");
}

/** Sleeps and polls until the response finishes, the run is stopped, or time runs out. */
async function pollResponse(run: ClaimedRun, responseId: string, attempt: number, polls = POLL_DELAYS.length) {
  for (const seconds of POLL_DELAYS.slice(0, Math.max(1, polls))) {
    await sleep(`${seconds}s`);
    const polled = await pollStrategyResponse(run.id, responseId);
    if (polled.state === "terminal") return settleStrategyResponse(run, responseId, attempt);
    if (polled.state === "stop") return stopStrategyResponse(run, responseId, attempt, polled.code);
  }
  return stopStrategyResponse(run, responseId, attempt, "provider_timeout");
}

/**
 * The reading of the files attached to the brand's first prompt: the saved one, or, on the brand's
 * first run, a fresh one made here before the run's own request (no credit is charged for it). Files
 * add to the written brief, so nothing here ends the run: without a reading it goes ahead from the
 * brief alone and the next run reads the files. A stop asked meanwhile is acted on by the caller's
 * own check before its paid call.
 */
async function readAttachedFiles(run: ClaimedRun): Promise<BriefFileNotes | null> {
  try {
    if (runStopDecision(await checkRun(run.id)).action !== "continue") return null;
    const started = await startFileReading(run);
    if (started.state !== "created") return started.state === "known" ? started.notes : null;
    for (const seconds of FILE_POLL_DELAYS) {
      await sleep(`${seconds}s`);
      const polled = await pollFileReading(run.id, started.responseId);
      if (polled.state === "terminal") return await settleFileReading(run, started.responseId);
      if (polled.state === "stop") {
        await stopFileReading(run, started.responseId, polled.code);
        return null;
      }
    }
    await stopFileReading(run, started.responseId, "provider_timeout");
    return null;
  } catch {
    return null;
  }
}
