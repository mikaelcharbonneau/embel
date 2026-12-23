import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const doubles = vi.hoisted(() => ({ logged: vi.fn() }));
vi.mock("../../src/server/http/errors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  logServerError: doubles.logged,
}));
import { claudeCostMicrousd, claudeModelId, CLAUDE_PRICES } from "../../src/server/ai/claude-models";
import {
  createEngineClaude,
  engineClaude,
  sendToClaude,
  type ClaudeRunDeps,
  type EngineClaude,
} from "../../src/server/engine/claude";
import { claudeReply, claudeRequest } from "../../src/server/engine/claude-format";
import { EngineProviderError, responseUsage } from "../../src/server/engine/openai";

// Synthetic transports and messages only; no live inference.
const model = "claude-sonnet-5-6";
const request = {
  model,
  instructions: "You are Embel.",
  input: [
    { role: "user", content: "The brief" },
    { role: "assistant", content: "Earlier reply" },
    { role: "user", content: "Try again" },
  ],
  reasoning: { effort: "medium", summary: "auto" },
  max_output_tokens: 24_000,
  max_tool_calls: 2,
  tools: [{ type: "web_search" }],
  tool_choice: "required",
  text: {
    format: {
      type: "json_schema",
      name: "strategy_competitors",
      strict: true,
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["message"],
        properties: { message: { type: "string", maxLength: 400 } },
      },
    },
  },
};
const source = (url: string, title: string) => ({
  type: "web_search_result",
  url,
  title,
  encrypted_content: "x",
  page_age: null,
});
function message(overrides: Record<string, unknown> = {}) {
  return {
    id: "msg_synthetic",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-6",
    content: [
      { type: "thinking", thinking: "Weighing the brief.", signature: "s" },
      { type: "text", text: "Let me look that up." },
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} },
      {
        type: "web_search_tool_result",
        tool_use_id: "srvtoolu_1",
        content: [source("https://example.com/", "A bakery")],
      },
      { type: "text", text: '{"message":"Done"}' },
    ],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: 1_000,
      cache_read_input_tokens: 200,
      cache_creation_input_tokens: 300,
      output_tokens: 400,
      server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 },
    },
    ...overrides,
  } as never;
}

describe("a request for Claude", () => {
  it("carries the instructions, conversation, effort, schema and search in Anthropic's own fields", () => {
    const sent = claudeRequest(request, model);
    expect(sent).toMatchObject({
      model: "claude-sonnet-5-6",
      max_tokens: 24_000,
      messages: request.input,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "medium", format: { type: "json_schema" } },
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 2 }],
      // A model with thinking on refuses a forced tool.
      tool_choice: { type: "auto" },
    });
    expect(sent.system).toMatch(/^You are Embel\./u);
    expect(sent.system).toMatch(/Search the web before you answer/u);
    // Anthropic refuses maxLength as a schema limit; it stays as a description.
    expect(JSON.stringify(sent.output_config)).not.toContain('"maxLength":');
    for (const field of ["temperature", "metadata", "reasoning", "text"]) expect(sent).not.toHaveProperty(field);
  });
  it("sends a plain prompt without tools, instructions or visible thinking when the request has none", () => {
    const sent = claudeRequest({ model, input: "Names, please", reasoning: { effort: "low" } }, "claude-haiku-5-5");
    expect(sent).toMatchObject({
      model: "claude-haiku-5-5",
      messages: [{ role: "user", content: "Names, please" }],
      thinking: { type: "adaptive", display: "omitted" },
      output_config: { effort: "low" },
    });
    for (const field of ["system", "tools", "tool_choice"]) expect(sent).not.toHaveProperty(field);
  });
});

describe("a reply from Claude", () => {
  it("keeps the last text as the answer, with its thoughts, sources and whole input usage", () => {
    const reply = claudeReply(message(), "req_1");
    expect(reply).toMatchObject({ id: "msg_synthetic", status: "completed", requestId: "req_1" });
    expect(reply.body).toMatchObject({
      model,
      service_tier: "default",
      output: [
        { type: "reasoning", summary: [{ type: "summary_text", text: "Weighing the brief." }] },
        {
          type: "web_search_call",
          status: "completed",
          action: { type: "search", sources: [{ url: "https://example.com/", title: "A bakery" }] },
        },
        { type: "message", status: "completed", content: [{ type: "output_text", text: '{"message":"Done"}' }] },
      ],
    });
    expect(responseUsage(reply.body)?.usage).toMatchObject({
      input_tokens: 1_500,
      output_tokens: 400,
      total_tokens: 1_900,
      input_tokens_details: { cached_tokens: 200, cache_write_tokens: 300 },
    });
  });
  it("never counts a failed search as research, and cuts a very long page title", () => {
    const failed = { type: "web_search_tool_result_error", error_code: "unavailable" };
    const reply = claudeReply(
      message({
        content: [
          { type: "web_search_tool_result", tool_use_id: "a", content: failed },
          {
            type: "web_search_tool_result",
            tool_use_id: "b",
            content: [source("https://example.com/", "x".repeat(900))],
          },
        ],
      }),
      null,
    );
    const { output } = reply.body as { output: { type: string; action: { sources: { title: string }[] } }[] };
    expect(output).toHaveLength(1);
    expect(output[0]!.action.sources[0]!.title).toHaveLength(300);
  });
  it.each([
    ["max_tokens", "incomplete"],
    ["pause_turn", "incomplete"],
    ["model_context_window_exceeded", "incomplete"],
    ["end_turn", "completed"],
  ])("reads the stop reason %s as %s", (stop_reason, status) => {
    expect(claudeReply(message({ stop_reason }), null).status).toBe(status);
  });
  it("passes a refusal on as a refusal and discards a reply that broke the schema", () => {
    const content = (stop_reason: string) =>
      (claudeReply(message({ stop_reason }), null).body as { output: { content?: unknown[] }[] }).output.at(-1)!
        .content;
    expect(content("refusal")).toEqual([{ type: "refusal" }]);
    expect(content("schema_enforcement_failed")).toEqual([{ type: "output_text", text: "" }]);
  });
});

describe("Claude's price", () => {
  const usage = {
    input_tokens: 90_000,
    output_tokens: 10_000,
    total_tokens: 100_000,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
  };
  it("bills tokens and searches, and Haiku's long prompts at their higher rate", () => {
    // Sonnet: 90,000 x $2 + 10,000 x $10 per million, and two searches at $0.01.
    expect(claudeCostMicrousd(CLAUDE_PRICES[model], usage, 2)).toBe(180_000 + 100_000 + 20_000);
    const haiku = CLAUDE_PRICES["claude-haiku-5-5"];
    expect(claudeCostMicrousd(haiku, usage)).toBe(9_000 + 5_000);
    expect(claudeCostMicrousd(haiku, { ...usage, input_tokens: 200_000 })).toBe(100_000 + 25_000);
  });
  it("recognises a model with or without its release date", () => {
    for (const name of ["claude-opus-5-6", "claude-opus-5-6-20261201"])
      expect(claudeModelId(name)).toBe("claude-opus-5-6");
    expect(claudeModelId("claude-opus-4-8")).toBeNull();
  });
});

describe("the connection to Anthropic", () => {
  beforeEach(() => doubles.logged.mockReset());
  const events = (list: { type: string }[]) =>
    list.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
  const opening = {
    type: "message_start",
    message: {
      ...(message({ content: [], stop_reason: null }) as object),
      usage: { input_tokens: 1_000, output_tokens: 1 },
    },
  };
  const thought = [
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Weighing the brief." } },
    { type: "content_block_stop", index: 0 },
  ];
  const ending = [
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: '{"message":"Done"}' } },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 400 } },
    { type: "message_stop" },
  ];
  const stream = (body: string) =>
    new Response(body, { headers: { "content-type": "text/event-stream", "request-id": "req_synthetic" } });
  const client = (fetch: typeof globalThis.fetch) =>
    createEngineClaude({ apiKey: "sk-ant-test-0000000000000000", fetch });

  it("sends one streamed request with the key, and reports each finished thought", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => stream(events([opening, ...thought, ...ending])));
    const onThought = vi.fn();
    const reply = await client(fetch).ask(model, request, new AbortController().signal, { onThought });
    expect(reply).toMatchObject({ id: "msg_synthetic", status: "completed", requestId: "req_synthetic" });
    expect(onThought.mock.calls).toEqual([["Weighing the brief."]]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
    expect(new Headers(init!.headers).get("authorization")).toBe("Bearer sk-ant-test-0000000000000000");
    expect(JSON.parse(String(init!.body))).toMatchObject({ stream: true, model: "claude-sonnet-5-6" });
  });
  it.each([
    [429, "retry"],
    [529, "retry"],
    [503, "retry"],
    [400, "rejected"],
    [401, "rejected"],
    [402, "rejected"],
    [504, "uncertain"],
  ])("reads HTTP %s as %s and never sends again by itself", async (status, disposition) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ type: "error", error: { type: "synthetic_error", message: "Private detail" } }, { status }),
    );
    await expect(client(fetch).ask(model, request, new AbortController().signal)).rejects.toMatchObject({
      name: "EngineProviderError",
      disposition,
      status,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    // A refusal (a wrong key, no credit left) is the operator's to fix, so it is logged; nothing private is in the line.
    expect(doubles.logged.mock.calls.map(([event, , details]) => [event, details])).toEqual(
      disposition === "rejected"
        ? [["claude_request_refused", { status: String(status), type: "synthetic_error", code: undefined }]]
        : [],
    );
    expect(JSON.stringify(doubles.logged.mock.calls)).not.toContain("Private detail");
  });
  it("does not send again once the account reached its monthly limit", async () => {
    const error = {
      type: "rate_limit_error",
      message: "Private detail",
      details: { error_code: "enforced_spend_limit_reached" },
    };
    const fetch = async () => Response.json({ type: "error", error }, { status: 429 });
    await expect(client(fetch).ask(model, request, new AbortController().signal)).rejects.toMatchObject({
      disposition: "rejected",
      status: 429,
    });
    expect(doubles.logged.mock.calls[0]?.[2]).toEqual({
      status: "429",
      type: "rate_limit_error",
      code: "enforced_spend_limit_reached",
    });
  });
  it("waits as long as the provider asks", async () => {
    const fetch = async () => Response.json({}, { status: 429, headers: { "retry-after": "7" } });
    await expect(client(fetch).ask(model, request, new AbortController().signal)).rejects.toMatchObject({
      retryAfterMs: 7_000,
    });
  });
  it("retries a connection that never opened, but not one lost part way", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    await expect(
      client(async () => Promise.reject(refused)).ask(model, request, new AbortController().signal),
    ).rejects.toMatchObject({ disposition: "retry" });
    await expect(
      client(async () => stream(events([opening, ...thought]))).ask(model, request, new AbortController().signal),
    ).rejects.toMatchObject({ disposition: "uncertain" });
  });
  it("says it is not configured without a usable key", () => {
    for (const key of ["", "short", "sk-ant-test 0000000000000000"]) {
      vi.stubEnv("ANTHROPIC_API_KEY", key);
      expect(() => engineClaude()).toThrow("provider_unconfigured");
    }
    vi.unstubAllEnvs();
  });
});

describe("sending once", () => {
  afterEach(() => vi.useRealTimers());
  const working = { status: "running", cancelRequested: false, paused: false } as const;
  const finished = claudeReply(message(), "req_1");
  function deps(ask: EngineClaude["ask"], overrides: Partial<ClaudeRunDeps> = {}) {
    return {
      claude: { ask: vi.fn(ask) },
      check: vi.fn<ClaudeRunDeps["check"]>(async () => working),
      save: vi.fn<ClaudeRunDeps["save"]>(async () => true),
      ...overrides,
    };
  }
  const work = { model, request, key: "attempt.1", send: 2 } as const;
  const run = { id: "cccccccc-3333-4333-8333-333333333333" };

  it("records the send before the request leaves, then returns the reply", async () => {
    const order: string[] = [];
    const d = deps(async () => (order.push("ask"), finished), {
      save: vi.fn(async () => (order.push("save"), true)),
    });
    await expect(sendToClaude(d, run, work)).resolves.toEqual({ state: "answered", reply: finished });
    expect(order).toEqual(["save", "ask"]);
    expect(vi.mocked(d.save).mock.calls[0]!.slice(0, 2)).toEqual([run.id, "sent.attempt.1.2"]);
  });
  it("never sends a request that may already have been sent", async () => {
    const d = deps(async () => finished, { save: vi.fn(async () => false) });
    await expect(sendToClaude(d, run, work)).resolves.toEqual({ state: "failed", code: "uncertain" });
    expect(d.claude.ask).not.toHaveBeenCalled();
  });
  it("sends nothing after Stop or while everything is paused", async () => {
    for (const [state, code] of [
      [{ ...working, cancelRequested: true }, "cancelled"],
      [{ ...working, paused: true }, "generation_paused"],
      [null, "cancelled"],
    ] as const) {
      const d = deps(async () => finished, { check: vi.fn(async () => state) });
      await expect(sendToClaude(d, run, work)).resolves.toEqual({ state: "stopped", code, partial: null });
      expect(d.save).not.toHaveBeenCalled();
      expect(d.claude.ask).not.toHaveBeenCalled();
    }
  });
  const untilStopped: EngineClaude["ask"] = (_model, _request, signal, progress) =>
    new Promise((_resolve, reject) => {
      progress?.onPartial?.(claudeReply(message(), null, true));
      signal.addEventListener("abort", () => reject(new EngineProviderError("uncertain", null)));
    });
  it("ends the call on Stop and hands back what was already used", async () => {
    let asked = 0;
    const d = deps(untilStopped, {
      check: vi.fn(async () => (asked++ ? { ...working, cancelRequested: true } : working)),
    });
    const sent = await sendToClaude(d, run, work, { checkEveryMs: 5 });
    expect(sent).toMatchObject({
      state: "stopped",
      code: "cancelled",
      partial: { id: "msg_synthetic", status: "cancelled" },
    });
    expect(responseUsage((sent as { partial: { body: unknown } }).partial.body)?.usage.output_tokens).toBe(400);
  });
  it("ends the call before the server's own time limit", async () => {
    await expect(sendToClaude(deps(untilStopped), run, work, { answerWithinMs: 10 })).resolves.toMatchObject({
      state: "stopped",
      code: "provider_timeout",
    });
  });
  it("tells a busy provider from a refusal and from a lost answer", async () => {
    const failing = (disposition: "retry" | "rejected" | "uncertain") =>
      sendToClaude(
        deps(() => Promise.reject(new EngineProviderError(disposition, 429, 3_000))),
        run,
        work,
      );
    await expect(failing("retry")).resolves.toEqual({ state: "retry", retryAfterMs: 3_000 });
    await expect(failing("rejected")).resolves.toEqual({ state: "failed", code: "rejected" });
    await expect(failing("uncertain")).resolves.toEqual({ state: "failed", code: "uncertain" });
  });
  it("saves thoughts as they come, and a failed save never loses the paid reply", async () => {
    const saveThoughts = vi.fn().mockRejectedValueOnce(new Error("database away")).mockResolvedValue(true);
    const d = deps(async (_model, _request, _signal, progress) => {
      progress?.onThought?.("**Reading**\n\nFirst thought.");
      progress?.onThought?.("**Comparing**\n\nSecond thought.");
      return finished;
    });
    await expect(sendToClaude(d, run, work, { saveThoughts })).resolves.toMatchObject({ state: "answered" });
    expect(saveThoughts).toHaveBeenCalledTimes(2);
    expect(saveThoughts.mock.calls[1]![0].parts).toHaveLength(2);
  });
});
