import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getVercelOidcToken } from "@vercel/oidc";
import type { AiModelId } from "@/domain/ai-models";
import { liveThoughts, type LiveThoughtText, type RunThoughts } from "@/domain/thoughts";
import { safeRequestId, type ResponsesRequest } from "../ai/openai-transport";
import { logServerError } from "../http/errors";
import { claudeReply, claudeRequest } from "./claude-format";
import { connectFailure, EngineProviderError, type BackgroundResponse } from "./openai";
import { AI_GATEWAY_ORIGIN, engineAiGatewayOrigin } from "./provider-origin";
import { runStopDecision, stopCode, type RunCheckState } from "./stop-check";

// Claude models for the generation engine (docs/ai-models.md), through Vercel AI Gateway's
// Anthropic Messages API and Anthropic's own SDK. There is no background mode and no lookup
// by id, so a reply is read in one streaming call inside one workflow step, and the call is
// recorded as sent before it is sent: an outcome that is lost is never paid for twice.

export type ClaudeProgress = {
  /** One finished thinking summary. */
  onThought?(text: string): void;
  /** What has arrived so far, with the usage reported so far. */
  onPartial?(partial: BackgroundResponse): void;
};
export interface EngineClaude {
  /** One paid request. Throws EngineProviderError; aborting `signal` ends it as "uncertain". */
  ask(
    model: AiModelId,
    request: ResponsesRequest,
    signal: AbortSignal,
    progress?: ClaudeProgress,
  ): Promise<BackgroundResponse>;
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 529]);
const UNCERTAIN_STATUSES = new Set([408, 409, 504]);

/** Classifies as OpenAI's client does (src/server/engine/openai.ts). A failure after the reply
 * started has no HTTP status and is uncertain: part of it was already paid for. */
function providerFailure(error: unknown, started: boolean): EngineProviderError {
  if (error instanceof EngineProviderError) return error;
  if (started) return new EngineProviderError("uncertain", null);
  if (error instanceof Anthropic.APIError && typeof error.status === "number") {
    const status: number = error.status;
    // The gateway has no credit, or this deployment may not use it: nothing a person can fix by trying again.
    if (status === 401 || status === 402 || status === 403)
      logServerError("claude_access_refused", new Error("claude_access_refused"), { status: String(status) });
    const seconds = Number((error.headers as Headers | undefined)?.get("retry-after"));
    const retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 60_000) : null;
    return new EngineProviderError(
      RETRY_STATUSES.has(status) ? "retry" : UNCERTAIN_STATUSES.has(status) ? "uncertain" : "rejected",
      status,
      retryAfterMs,
    );
  }
  // The SDK wraps the network error, which carries its reason one level further down.
  const cause = error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined;
  return new EngineProviderError(connectFailure(error) || connectFailure(cause) ? "retry" : "uncertain", null);
}

export function createEngineClaude(options: {
  /** A gateway key, or the deployment's own short-lived Vercel token, read again for every request. */
  token: () => Promise<string>;
  fetch?: typeof fetch;
  origin?: string;
}): EngineClaude {
  return {
    async ask(model, request, signal, progress = {}) {
      let authToken: string;
      try {
        authToken = await options.token();
      } catch {
        throw new Error("provider_unconfigured");
      }
      const client = new Anthropic({
        authToken,
        baseURL: options.origin ?? AI_GATEWAY_ORIGIN,
        // The workflow decides about retries, after recording each send.
        maxRetries: 0,
        ...(options.fetch ? { fetch: options.fetch } : {}),
      });
      let started = false;
      try {
        const stream = client.messages.stream(
          {
            ...claudeRequest(request, model),
            // Anthropic itself, never another host of the same model: its prices and terms are the ones recorded.
            ...{ providerOptions: { gateway: { only: ["anthropic"] } } },
          },
          { signal },
        );
        stream.on("streamEvent", (event, snapshot) => {
          started = true;
          if (event.type === "message_start" || event.type === "message_delta" || event.type === "content_block_stop")
            progress.onPartial?.(claudeReply(snapshot, null, true));
        });
        stream.on("contentBlock", (block) => {
          if (block.type === "thinking" && block.thinking) progress.onThought?.(block.thinking);
        });
        const message = await stream.finalMessage();
        return claudeReply(message, safeRequestId(stream.request_id ?? null));
      } catch (error) {
        throw providerFailure(error, started);
      }
    },
  };
}

let shared: EngineClaude | null = null;
/** The engine's Claude client: AI_GATEWAY_API_KEY when set, otherwise the deployment's Vercel token. */
export function engineClaude(): EngineClaude {
  shared ??= createEngineClaude({
    origin: engineAiGatewayOrigin(),
    token: async () => {
      const token = process.env.AI_GATEWAY_API_KEY?.trim() || (await getVercelOidcToken());
      if (!/^\S{16,}$/u.test(token)) throw new Error("provider_unconfigured");
      return token;
    },
  });
  return shared;
}

export type ClaudeRunDeps = {
  claude: EngineClaude;
  /** `engine_check`: null once the run is gone (its account was deleted). */
  check(runId: string): Promise<RunCheckState | null>;
  /** `engine_save_output`; false when the output was already there or the run already ended. */
  save(
    runId: string,
    outputKey: string,
    output: unknown,
    responseId: string | null,
    costMicrousd: number,
  ): Promise<boolean>;
};
export type ClaudeSend =
  | { state: "answered"; reply: BackgroundResponse }
  /** Stopped, paused or out of time: `partial` holds the id and usage reported before the call was ended. */
  | {
      state: "stopped";
      code: "cancelled" | "generation_paused" | "provider_timeout";
      partial: BackgroundResponse | null;
    }
  /** Nothing was generated: the caller may send again under the next `send` number. */
  | { state: "retry"; retryAfterMs: number | null }
  | { state: "failed"; code: "rejected" | "uncertain" };

/** One call is a single step, so it must end well inside the function's time limit. */
const ANSWER_WITHIN_MS = 270_000;
const CHECK_EVERY_MS = 4_000;

/**
 * One paid Claude request, start to finish, as one durable step.
 *
 * `sent.<key>.<send>` is saved before the call. If the step runs again after a crash, that
 * marker is already there and the request counts as lost ("uncertain") instead of being
 * bought twice. While Claude works, Stop and a pause are checked as often as for OpenAI and
 * end the call; thinking summaries are handed on as each one is finished.
 */
export async function sendToClaude(
  deps: ClaudeRunDeps,
  run: { id: string },
  message: { model: AiModelId; request: ResponsesRequest; key: string; send: number },
  options: {
    saveThoughts?(thoughts: RunThoughts): Promise<unknown>;
    answerWithinMs?: number;
    checkEveryMs?: number;
    now?: () => Date;
  } = {},
): Promise<ClaudeSend> {
  const stop = stopCode(runStopDecision(await deps.check(run.id)));
  if (stop) return { state: "stopped", code: stop, partial: null };
  const sentAt = (options.now?.() ?? new Date()).toISOString();
  if (!(await deps.save(run.id, `sent.${message.key}.${message.send}`, { sentAt }, null, 0)))
    return { state: "failed", code: "uncertain" };

  const controller = new AbortController();
  const ending: { code: "cancelled" | "generation_paused" | "provider_timeout" | null } = { code: null };
  const end = (code: NonNullable<typeof ending.code>) => {
    ending.code ??= code;
    controller.abort();
  };
  let partial: BackgroundResponse | null = null;
  let checking = false;
  const deadline = setTimeout(() => end("provider_timeout"), options.answerWithinMs ?? ANSWER_WITHIN_MS);
  const watch = setInterval(() => {
    if (checking) return;
    checking = true;
    deps
      .check(run.id)
      .then((state) => {
        const code = stopCode(runStopDecision(state));
        if (code) end(code);
      })
      // A failed check changes nothing; the next one asks again.
      .catch(() => {})
      .finally(() => {
        checking = false;
      });
  }, options.checkEveryMs ?? CHECK_EVERY_MS);
  const texts: LiveThoughtText[] = [];
  let saving: Promise<unknown> = Promise.resolve();
  try {
    const reply = await deps.claude.ask(message.model, message.request, controller.signal, {
      onPartial: (value) => {
        partial = value;
      },
      onThought: (text) => {
        texts.push({ key: String(texts.length), text });
        const thoughts = liveThoughts(texts);
        // Shown while Claude still works; the finished reply saves them again, so a failed save loses nothing.
        if (thoughts && options.saveThoughts)
          saving = saving.then(() => options.saveThoughts!(thoughts)).catch(() => {});
      },
    });
    return { state: "answered", reply };
  } catch (error) {
    if (ending.code) return { state: "stopped", code: ending.code, partial };
    if (!(error instanceof EngineProviderError)) throw error;
    if (error.disposition === "retry") return { state: "retry", retryAfterMs: error.retryAfterMs };
    return { state: "failed", code: error.disposition };
  } finally {
    clearTimeout(deadline);
    clearInterval(watch);
    await saving;
  }
}
