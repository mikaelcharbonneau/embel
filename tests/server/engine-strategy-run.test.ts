import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { FatalError, RetryableError } from "workflow";
import { initializeGuidedInterview } from "../../src/domain/guided-interview";
import type { AiModelId } from "../../src/domain/ai-models";
import { contextSnapshotSchema, type GuidedStage } from "../../src/domain/projects";
import { strategyJobResultSchema, type StrategyOperation } from "../../src/domain/strategy-jobs";
import {
  createEngineOpenAI,
  EngineProviderError,
  type BackgroundResponse,
  type EngineOpenAI,
} from "../../src/server/engine/openai";
import { enginePolicyIdentity, engineStrategyPolicy, strategyRunInputSchema } from "../../src/server/engine/strategy";
import type { EngineClaude } from "../../src/server/engine/claude";
import {
  askClaudeForStrategy,
  attemptRequest,
  createStrategyAttempt,
  pollStrategyAttempt,
  prepareStrategyAttempt,
  readStrategyRun,
  recordStrategyReply,
  settleStrategyAttempt,
  stopStrategyAttempt,
  StrategyRunError,
  watchStrategyAttempt,
  type ClaimedStrategyRun,
  type StrategyRunDeps,
} from "../../src/server/engine/strategy-run";

// Synthetic transports and responses only; no live inference.
const owner = "aaaaaaaa-1111-4111-8111-111111111111",
  project = "bbbbbbbb-2222-4222-8222-222222222222",
  runId = "cccccccc-3333-4333-8333-333333333333";
const now = "2026-11-09T20:00:00.000Z";

function claimed(
  stage: GuidedStage = "competitors",
  revision = 2,
  overrides: { policy?: unknown; model?: AiModelId } = {},
): ClaimedStrategyRun {
  const operation: StrategyOperation = `strategy.${stage}`;
  const context = initializeGuidedInterview(
    contextSnapshotSchema.parse({
      description: "Synthetic bakery brief",
      intake: {
        conversation: [
          { id: "first-message", kind: "user_message", text: "Office bread subscriptions", createdAt: now },
        ],
      },
    }),
    {
      id: "current-turn",
      userMessageId: "first-message",
      stage,
      purpose: stage === "competitors" ? "research" : "propose",
      inputRevision: revision,
    },
  );
  const policy = overrides.policy ?? engineStrategyPolicy(operation, overrides.model);
  const input = {
    revision,
    ...(overrides.model ? { model: overrides.model } : {}),
    request: {
      version: 3,
      context,
      policy,
      assistantHistory: { entries: [], truncated: false },
      spendControl: "uncapped",
      policyIdentity: enginePolicyIdentity(operation, overrides.model),
    },
  };
  return { id: runId, ownerId: owner, projectId: project, kind: operation, input };
}

const competitor = {
  name: "Synthetic Bakery",
  relevance: "Delivers bread to offices",
  url: "https://example.com/",
  sourceUrls: ["https://example.com/"],
};
function choices(payload: unknown = competitor) {
  return {
    kind: "choices",
    targetStage: null,
    message: "Here are brands you compete with.",
    question: "Which should we compare against?",
    selection: null,
    options: [
      {
        label: "Synthetic Bakery",
        description: "A useful explanation",
        recommended: true,
        recommendationReason: "Closest offer",
        payload,
      },
    ],
  };
}
function response(text: string, status = "completed", search = true) {
  return {
    id: "resp_synthetic_engine",
    model: "gpt-6.1-sol",
    service_tier: "default",
    status,
    usage: {
      input_tokens: 20_000,
      output_tokens: 800,
      total_tokens: 20_800,
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    },
    output: [
      ...(search
        ? [
            {
              type: "web_search_call",
              status: "completed",
              action: {
                type: "search",
                sources: [{ type: "url", url: "https://example.com/", title: "Synthetic source" }],
              },
            },
          ]
        : []),
      {
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
  };
}
const background = (body: { id: string; status: string }): BackgroundResponse => ({
  id: body.id,
  status: body.status as BackgroundResponse["status"],
  body,
  requestId: "req_synthetic",
});

function openai(
  overrides: Partial<EngineOpenAI> = {},
): EngineOpenAI & { [K in keyof EngineOpenAI]: ReturnType<typeof vi.fn> } {
  return {
    countInputTokens: vi.fn(async () => 1_200),
    create: vi.fn(async () => background({ id: "resp_synthetic_engine", status: "queued" })),
    retrieve: vi.fn(async () => background(response(JSON.stringify(choices())))),
    cancel: vi.fn(async () => background({ ...response("", "cancelled"), status: "cancelled" })),
    ...overrides,
  } as never;
}
function deps(
  provider: EngineOpenAI,
  check: { status: string; cancelRequested: boolean; paused: boolean } | null = {
    status: "running",
    cancelRequested: false,
    paused: false,
  },
) {
  const save = vi.fn<StrategyRunDeps["save"]>(async () => true);
  const saveThoughts = vi.fn<StrategyRunDeps["saveThoughts"]>(async () => true);
  return { openai: provider, check: vi.fn(async () => check), save, saveThoughts } satisfies StrategyRunDeps;
}

describe("reading a Strategy run's frozen input", () => {
  it("accepts the hosted guided policy and binds the run's revision", () => {
    const { operation, job } = readStrategyRun(claimed());
    expect(operation).toBe("strategy.competitors");
    expect(job).toMatchObject({
      id: runId,
      ownerId: owner,
      projectId: project,
      inputRevision: 2,
      reservedCostMicrousd: 0,
    });
  });
  it("refuses another model or limit, and malformed input", () => {
    const changed = { ...engineStrategyPolicy("strategy.competitors"), maxOutputTokens: 99_999 };
    expect(() => readStrategyRun(claimed("competitors", 2, { policy: changed }))).toThrow(StrategyRunError);
    expect(() => readStrategyRun({ ...claimed(), input: { revision: 2 } })).toThrow("invalid_run_input");
    expect(() => readStrategyRun({ ...claimed(), kind: "engine.probe" })).toThrow("invalid_run_input");
  });
  it("keeps the request inside start_generation's input limit for a fresh project", () => {
    expect(
      new TextEncoder().encode(JSON.stringify(strategyRunInputSchema.parse(claimed().input))).byteLength,
    ).toBeLessThan(56_000);
  });
});

describe("preparing and creating a background response", () => {
  it("builds the exact request once, with free token counting and a stable request key", async () => {
    const provider = openai();
    const prepared = await prepareStrategyAttempt(claimed(), provider);
    expect(provider.countInputTokens).toHaveBeenCalledOnce();
    expect(prepared.request).toMatchObject({
      model: "gpt-6.1-sol",
      tool_choice: "required",
      max_tool_calls: 2,
      service_tier: "default",
    });
    expect(prepared.requestKey).toMatch(/^[a-f0-9]{64}$/u);
    expect(await prepareStrategyAttempt(claimed(), openai())).toEqual(prepared);
  });
  it("retries a token count outage and refuses a turn that doesn't match the run", async () => {
    await expect(
      prepareStrategyAttempt(
        claimed(),
        openai({
          countInputTokens: vi.fn(async () => {
            throw new Error("offline");
          }),
        }),
      ),
    ).rejects.toBeInstanceOf(EngineProviderError);
    const stale = claimed();
    stale.input = { ...(stale.input as object), revision: 3 };
    await expect(prepareStrategyAttempt(stale, openai())).rejects.toThrow("guided_request_mismatch");
  });
  it("re-prompts once with the unusable reply and an instruction, under its own request key", async () => {
    const provider = openai();
    const prepared = await prepareStrategyAttempt(claimed(), provider);
    await createStrategyAttempt(provider, prepared, 1, null);
    await createStrategyAttempt(provider, prepared, 2, { code: "provider_invalid_output", previousText: "{not json" });
    expect(provider.create.mock.calls[0]).toEqual([prepared.request, prepared.requestKey, { live: true }]);
    const [second, key] = provider.create.mock.calls[1]!;
    expect(key).toBe(`${prepared.requestKey}:2`);
    expect(second.input).toEqual([
      ...(prepared.request.input as unknown[]),
      { role: "assistant", content: "{not json" },
      { role: "user", content: expect.stringContaining("Reply again with JSON") },
    ]);
    expect(attemptRequest(prepared, { code: "provider_research_missing", previousText: null }).input).toHaveLength(
      (prepared.request.input as unknown[]).length + 1,
    );
  });
});

describe("polling, settling and stopping", () => {
  it("stops before polling when the run was cancelled or the engine paused", async () => {
    const provider = openai();
    expect(
      await pollStrategyAttempt(
        deps(provider, { status: "running", cancelRequested: true, paused: false }),
        runId,
        "resp_synthetic_engine",
      ),
    ).toEqual({ state: "stop", code: "cancelled" });
    expect(
      await pollStrategyAttempt(
        deps(provider, { status: "running", cancelRequested: false, paused: true }),
        runId,
        "resp_synthetic_engine",
      ),
    ).toEqual({ state: "stop", code: "generation_paused" });
    // An account deletion purged the run: engine_check answers NULL, and the poll stops instead of throwing.
    expect(await pollStrategyAttempt(deps(provider, null), runId, "resp_synthetic_engine")).toEqual({
      state: "stop",
      code: "cancelled",
    });
    expect(provider.retrieve).not.toHaveBeenCalled();
  });
  it("reports pending until the response finishes", async () => {
    const provider = openai({
      retrieve: vi.fn(async () => background({ id: "resp_synthetic_engine", status: "in_progress" })),
    });
    expect(await pollStrategyAttempt(deps(provider), runId, "resp_synthetic_engine")).toEqual({ state: "pending" });
    expect(await pollStrategyAttempt(deps(openai()), runId, "resp_synthetic_engine")).toEqual({ state: "terminal" });
  });
  it("saves a verified result once, with its response id and cost from usage", async () => {
    const run = deps(openai());
    expect(await settleStrategyAttempt(run, claimed(), "resp_synthetic_engine", 1)).toEqual({ state: "succeeded" });
    const [savedRun, key, output, responseId, cost] = run.save.mock.calls[0]!;
    expect([savedRun, key, responseId]).toEqual([runId, "result", "resp_synthetic_engine"]);
    expect(strategyJobResultSchema.parse(output).guidance).toMatchObject({
      kind: "choices",
      turnId: "current-turn",
      options: [{ payload: { origin: "research" } }],
    });
    // 20,000 input tokens at $2/M plus 800 output at $10/M plus one search at $0.01.
    expect(cost).toBe(40_000 + 8_000 + 10_000);
  });
  it("records an unusable reply as a correctable attempt and a refusal as final", async () => {
    const invalid = deps(openai({ retrieve: vi.fn(async () => background(response("{not json"))) }));
    expect(await settleStrategyAttempt(invalid, claimed(), "resp_synthetic_engine", 1)).toEqual({
      state: "failed",
      code: "provider_invalid_output",
      correctable: true,
      previousText: "{not json",
    });
    expect(invalid.save).toHaveBeenCalledWith(
      runId,
      "attempt.1",
      { code: "provider_invalid_output" },
      "resp_synthetic_engine",
      58_000,
    );
    const refusal = response("");
    refusal.output[1] = {
      type: "message",
      role: "assistant",
      status: "completed",
      content: [{ type: "refusal", refusal: "No." }],
    } as never;
    const refused = deps(openai({ retrieve: vi.fn(async () => background(refusal)) }));
    expect(await settleStrategyAttempt(refused, claimed(), "resp_synthetic_engine", 2)).toMatchObject({
      state: "failed",
      code: "provider_refusal",
      correctable: false,
    });
  });
  it("cancels the open response at OpenAI and keeps what it cost", async () => {
    const provider = openai();
    const run = deps(provider);
    expect(await stopStrategyAttempt(run, claimed(), "resp_synthetic_engine", 1, "cancelled")).toEqual({
      state: "stopped",
      code: "cancelled",
    });
    expect(provider.cancel).toHaveBeenCalledWith("resp_synthetic_engine");
    expect(run.save).toHaveBeenCalledWith(runId, "attempt.1", { code: "cancelled" }, "resp_synthetic_engine", 58_000);
    const gone = deps(
      openai({
        cancel: vi.fn(async () => {
          throw new EngineProviderError("rejected", 404);
        }),
      }),
    );
    expect(await stopStrategyAttempt(gone, claimed(), "resp_synthetic_engine", 1, "provider_timeout")).toEqual({
      state: "failed",
      code: "provider_timeout",
      correctable: false,
      previousText: null,
    });
    expect(gone.save).toHaveBeenCalledWith(
      runId,
      "attempt.1",
      { code: "provider_timeout" },
      "resp_synthetic_engine",
      0,
    );
  });
});

describe("watching Embel think", () => {
  const event = (sequenceNumber: number, type: string, data: Record<string, unknown> = {}) => ({
    type,
    sequenceNumber,
    data: { type, sequence_number: sequenceNumber, ...data },
  });
  const delta = (n: number, text: string) =>
    event(n, "response.reasoning_summary_text.delta", { item_id: "rs_1", summary_index: 0, delta: text });
  const streaming = (events: ReturnType<typeof event>[], fail?: Error) =>
    vi.fn<NonNullable<EngineOpenAI["events"]>>(async (_id, after, onEvent) => {
      for (const item of events) if (item.sequenceNumber > after && (await onEvent(item)) === false) return;
      if (fail) throw fail;
    });

  it("saves the thoughts it reads and ends with the response", async () => {
    const events = streaming([delta(3, "**Plan**\nCompare"), delta(4, " rivals."), event(5, "response.completed")]);
    const run = deps(openai({ events }));
    expect(await watchStrategyAttempt(run, runId, "resp_synthetic_engine", 2, { cursor: 2, texts: [] }, 5_000)).toEqual(
      { state: "terminal" },
    );
    expect(events.mock.calls[0]!.slice(0, 2)).toEqual(["resp_synthetic_engine", 2]);
    expect(run.saveThoughts).toHaveBeenLastCalledWith(runId, "thoughts.2", {
      version: 1,
      parts: [{ title: "Plan", text: "Compare rivals." }],
    });
  });
  it("hands its place to the next watch when the stream closes early", async () => {
    const run = deps(openai({ events: streaming([delta(1, "Thinking")]) }));
    expect(await watchStrategyAttempt(run, runId, "resp_synthetic_engine", 1, { cursor: 0, texts: [] }, 5_000)).toEqual(
      { state: "pending", cursor: 1, texts: [{ key: "rs_1:0", text: "Thinking" }] },
    );
    // A failure after reading something is a dropped stream, not an unreadable response.
    const dropped = deps(openai({ events: streaming([delta(2, " more")], new Error("reset")) }));
    expect(
      await watchStrategyAttempt(
        dropped,
        runId,
        "resp_synthetic_engine",
        1,
        { cursor: 1, texts: [{ key: "rs_1:0", text: "Thinking" }] },
        5_000,
      ),
    ).toEqual({ state: "pending", cursor: 2, texts: [{ key: "rs_1:0", text: "Thinking more" }] });
  });
  it("falls back to polling when the events can't be read", async () => {
    const refused = deps(openai({ events: streaming([], new EngineProviderError("rejected", 400)) }));
    expect(
      await watchStrategyAttempt(refused, runId, "resp_synthetic_engine", 1, { cursor: 0, texts: [] }, 5_000),
    ).toEqual({ state: "unavailable" });
    expect(refused.saveThoughts).not.toHaveBeenCalled();
    expect(
      await watchStrategyAttempt(deps(openai()), runId, "resp_synthetic_engine", 1, { cursor: 0, texts: [] }, 5_000),
    ).toEqual({ state: "unavailable" });
  });
  it("stops before reading when the run was cancelled", async () => {
    const events = streaming([]);
    expect(
      await watchStrategyAttempt(
        deps(openai({ events }), { status: "running", cancelRequested: true, paused: false }),
        runId,
        "resp_synthetic_engine",
        1,
        { cursor: 0, texts: [] },
        5_000,
      ),
    ).toEqual({ state: "stop", code: "cancelled" });
    expect(events).not.toHaveBeenCalled();
  });
});

describe("OpenAI background helper", () => {
  const reply = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const client = (fetcher: typeof fetch) => createEngineOpenAI({ apiKey: "sk-synthetic-engine-key", fetch: fetcher });
  const failure = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      return error as EngineProviderError;
    }
    throw new Error("Expected a failure");
  };

  it("creates in background mode without storing, and reads the id", async () => {
    const fetcher = vi.fn(async () => reply(200, { id: "resp_created", status: "queued" }));
    expect(await client(fetcher as never).create({ model: "gpt-6.1-sol" }, "key-1")).toMatchObject({
      id: "resp_created",
      status: "queued",
    });
    const [url, init] = fetcher.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(JSON.parse(String(init.body))).toEqual({
      model: "gpt-6.1-sol",
      background: true,
      store: false,
      stream: false,
    });
    expect(init.redirect).toBe("error");
  });
  it("creates a live response, reads only until it has its id, and resumes its events by sequence", async () => {
    const stream = (...events: unknown[]) =>
      new Response(events.map((item) => `event: x\ndata: ${JSON.stringify(item)}\n\n`).join(""), {
        status: 200,
        headers: { "content-type": "text/event-stream", "x-request-id": "req_live" },
      });
    const created = vi.fn(async () =>
      stream(
        { type: "response.created", sequence_number: 0, response: { id: "resp_live", status: "queued" } },
        { type: "response.in_progress", sequence_number: 1 },
      ),
    );
    expect(await client(created as never).create({ model: "gpt-6.1-sol" }, "key-2", { live: true })).toMatchObject({
      id: "resp_live",
      status: "queued",
      requestId: "req_live",
    });
    const [, init] = created.mock.calls[0]! as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ background: true, store: false, stream: true });
    expect(new Headers(init.headers).get("x-client-request-id")).toBe("key-2");
    // Accepted, but no id: the one outcome that must never be re-sent.
    expect(
      await failure(() =>
        client(vi.fn(async () => stream({ type: "error" })) as never).create({}, "k", { live: true }),
      ),
    ).toMatchObject({ disposition: "uncertain" });
    expect(
      await failure(() => client(vi.fn(async () => reply(429)) as never).create({}, "k", { live: true })),
    ).toMatchObject({ disposition: "retry" });

    const read = vi.fn(async () =>
      stream(
        { type: "response.reasoning_summary_text.delta", sequence_number: 8, delta: "Hi" },
        { type: "response.completed", sequence_number: 9 },
        { type: "never.read", sequence_number: 10 },
      ),
    );
    const seen: number[] = [];
    await client(read as never).events!(
      "resp_live",
      7,
      (item) => {
        seen.push(item.sequenceNumber);
        return item.type !== "response.completed";
      },
      new AbortController().signal,
    );
    expect(seen).toEqual([8, 9]);
    expect((read.mock.calls[0]! as unknown as [string])[0]).toBe(
      "https://api.openai.com/v1/responses/resp_live?stream=true&starting_after=7",
    );
    expect(
      await failure(() =>
        client(vi.fn(async () => reply(400)) as never).events!("resp_live", 0, () => {}, new AbortController().signal),
      ),
    ).toMatchObject({ disposition: "rejected" });
  });
  it("retries 429 and 5xx, never re-sends an uncertain create, and refuses other 4xx", async () => {
    expect(
      await failure(() => client(vi.fn(async () => reply(429, {}, { "retry-after": "7" })) as never).create({}, "k")),
    ).toMatchObject({ disposition: "retry", status: 429, retryAfterMs: 7000 });
    expect(await failure(() => client(vi.fn(async () => reply(503)) as never).create({}, "k"))).toMatchObject({
      disposition: "retry",
    });
    expect(await failure(() => client(vi.fn(async () => reply(400)) as never).create({}, "k"))).toMatchObject({
      disposition: "rejected",
    });
    expect(await failure(() => client(vi.fn(async () => reply(504)) as never).create({}, "k"))).toMatchObject({
      disposition: "uncertain",
    });
    expect(await failure(() => client(vi.fn(async () => reply(504)) as never).retrieve("resp_x"))).toMatchObject({
      disposition: "retry",
    });
    expect(
      await failure(() => client(vi.fn(async () => reply(200, { nope: true })) as never).create({}, "k")),
    ).toMatchObject({ disposition: "uncertain" });
  });
  it("retries a connection that never opened but not one dropped after sending", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    const reset = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    expect(
      await failure(() =>
        client(
          vi.fn(async () => {
            throw refused;
          }) as never,
        ).create({}, "k"),
      ),
    ).toMatchObject({ disposition: "retry" });
    expect(
      await failure(() =>
        client(
          vi.fn(async () => {
            throw reset;
          }) as never,
        ).create({}, "k"),
      ),
    ).toMatchObject({ disposition: "uncertain" });
    expect(
      await failure(() =>
        client(
          vi.fn(async () => {
            throw reset;
          }) as never,
        ).cancel("resp_x"),
      ),
    ).toMatchObject({ disposition: "retry" });
  });
});

describe("workflow step decisions", () => {
  it("turns provider dispositions into retry or fail-now for the workflow", async () => {
    const thrown = { error: new EngineProviderError("retry", 429, 3000) as Error };
    vi.doMock("../../src/server/engine/openai", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      engineOpenAI: () =>
        openai({
          create: vi.fn(async () => {
            throw thrown.error;
          }),
        }),
    }));
    const { createStrategyResponse } = await import("../../src/workflows/strategy-steps");
    const prepared = { request: { model: "gpt-6.1-sol" }, requestKey: "a".repeat(64) };
    await expect(createStrategyResponse(prepared, 1, null)).rejects.toBeInstanceOf(RetryableError);
    thrown.error = new EngineProviderError("uncertain", null);
    await expect(createStrategyResponse(prepared, 1, null)).rejects.toThrow(new FatalError("provider_outcome_unknown"));
    thrown.error = new EngineProviderError("rejected", 400);
    await expect(createStrategyResponse(prepared, 1, null)).rejects.toThrow("provider_request_rejected");
    vi.doUnmock("../../src/server/engine/openai");
  });
});

describe("a Strategy run on a Claude model", () => {
  const model: AiModelId = "claude-opus-5-6";
  const run = () => claimed("competitors", 2, { model });
  const answer = (text = JSON.stringify(choices())) =>
    background({ ...response(text), id: "msg_synthetic_engine", model } as { id: string; status: string });
  const claude = (ask: EngineClaude["ask"]) => ({ ask: vi.fn(ask) });
  const claudeDeps = (ask: EngineClaude["ask"], check?: Parameters<typeof deps>[1]) => ({
    ...deps(openai(), check),
    claude: claude(ask),
  });

  it("prepares the same request for the chosen model without asking OpenAI anything", async () => {
    const prepared = await prepareStrategyAttempt(run(), null);
    expect(prepared.request).toMatchObject({ model, tool_choice: "required", max_tool_calls: 2 });
    expect(prepared.requestKey).not.toBe((await prepareStrategyAttempt(claimed(), openai())).requestKey);
  });
  it("sends it once, then saves the checked answer with Claude's name and price", async () => {
    const run_ = run(),
      prepared = await prepareStrategyAttempt(run_, null);
    const work = claudeDeps(async () => answer());
    const asked = await askClaudeForStrategy(work, run_, prepared, 1, 1, null);
    expect(asked).toMatchObject({ state: "answered", reply: { id: "msg_synthetic_engine" } });
    expect(work.claude.ask).toHaveBeenCalledOnce();
    expect(work.claude.ask.mock.calls[0]![0]).toBe(model);
    expect(work.save.mock.calls).toEqual([[runId, "sent.attempt.1.1", { sentAt: expect.any(String) }, null, 0]]);
    expect(await recordStrategyReply(work, run_, answer(), 1)).toEqual({ state: "succeeded" });
    const [, key, output, responseId, cost] = work.save.mock.calls[1]!;
    expect([key, responseId]).toEqual(["result", "msg_synthetic_engine"]);
    expect(strategyJobResultSchema.parse(output)).toMatchObject({ provider: "anthropic", model });
    // 20,000 input tokens at $4/M plus 800 output at $20/M plus one search at $0.01.
    expect(cost).toBe(80_000 + 16_000 + 10_000);
  });
  it("asks once more after an unusable answer, as for OpenAI", async () => {
    const work = claudeDeps(async () => answer());
    expect(await recordStrategyReply(work, run(), answer("{not json"), 1)).toMatchObject({
      state: "failed",
      code: "provider_invalid_output",
      correctable: true,
    });
    const run_ = run(),
      prepared = await prepareStrategyAttempt(run_, null);
    await askClaudeForStrategy(work, run_, prepared, 2, 1, {
      code: "provider_invalid_output",
      previousText: "{not json",
    });
    expect(work.claude.ask.mock.calls[0]![1].input).toHaveLength((prepared.request.input as unknown[]).length + 2);
  });
  it("refuses an answer from another model than the one that was chosen", async () => {
    const work = claudeDeps(async () => answer());
    const other = background({ ...response(JSON.stringify(choices())), id: "msg_other", model: "claude-haiku-5-5" } as {
      id: string;
      status: string;
    });
    expect(await recordStrategyReply(work, run(), other, 1)).toMatchObject({ state: "failed", correctable: false });
    expect(work.save.mock.calls.every(([, key]) => key !== "result")).toBe(true);
  });
  it("says why a request that got no answer ended, and never sends a lost one again", async () => {
    const run_ = run(),
      prepared = await prepareStrategyAttempt(run_, null);
    const failing = (error: Error) => claudeDeps(async () => Promise.reject(error));
    const ended = (code: string) => ({ state: "ended", result: { state: "failed", code, correctable: false } });
    expect(
      await askClaudeForStrategy(failing(new EngineProviderError("rejected", 400)), run_, prepared, 1, 1, null),
    ).toMatchObject(ended("provider_request_rejected"));
    expect(
      await askClaudeForStrategy(failing(new EngineProviderError("uncertain", null)), run_, prepared, 1, 1, null),
    ).toMatchObject(ended("provider_outcome_unknown"));
    expect(
      await askClaudeForStrategy(failing(new EngineProviderError("retry", 529, 3_000)), run_, prepared, 1, 1, null),
    ).toEqual({ state: "retry", retryAfterMs: 3_000 });
    const crashed = claudeDeps(async () => answer());
    crashed.save.mockResolvedValue(false);
    expect(await askClaudeForStrategy(crashed, run_, prepared, 1, 1, null)).toMatchObject(
      ended("provider_outcome_unknown"),
    );
    expect(crashed.claude.ask).not.toHaveBeenCalled();
  });
  it("sends nothing once the person pressed Stop", async () => {
    const run_ = run(),
      prepared = await prepareStrategyAttempt(run_, null);
    const work = claudeDeps(async () => answer(), { status: "running", cancelRequested: true, paused: false });
    expect(await askClaudeForStrategy(work, run_, prepared, 1, 1, null)).toEqual({
      state: "ended",
      result: { state: "stopped", code: "cancelled" },
    });
    expect(work.claude.ask).not.toHaveBeenCalled();
  });
  it("refuses a run whose policy belongs to another model than the one it was priced for", () => {
    expect(readStrategyRun(run()).model).toBe(model);
    expect(readStrategyRun(claimed()).model).toBeNull();
    expect(() =>
      readStrategyRun(claimed("competitors", 2, { model, policy: engineStrategyPolicy("strategy.competitors") })),
    ).toThrow("policy_mismatch");
  });
});
