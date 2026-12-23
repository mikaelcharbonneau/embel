import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import type { AiModelId } from "@/domain/ai-models";
import type { ResponsesRequest } from "../ai/openai-transport";
import { claudeModelId, CLAUDE_MODELS } from "../ai/claude-models";
import type { BackgroundResponse } from "./openai";

/*
 * Between Embel's requests and Claude (docs/ai-models.md). Strategy and Naming build one
 * request and check one shape of reply, OpenAI's Responses shape. This file turns that
 * request into Anthropic's Messages format and a Claude message back into that reply shape,
 * so every check on names, sources, costs and JSON applies to Claude's replies unchanged.
 */

type MessageParams = Omit<Anthropic.MessageCreateParamsNonStreaming, "stream">;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const SEARCH_FIRST =
  "Search the web before you answer: use the web_search tool first, then reply only with the JSON the output format asks for.";
const DEFAULT_MAX_TOKENS = 16_000;

/** The same request for a Claude model: instructions as the system prompt, the JSON schema as a
 * structured output, the thinking effort, and Anthropic's web search where a search is required. */
export function claudeRequest(request: ResponsesRequest, model: AiModelId): MessageParams {
  const input = typeof request.input === "string" ? [{ role: "user", content: request.input }] : request.input;
  if (!Array.isArray(input)) throw new Error("invalid_run_input");
  const messages = input.map((item): Anthropic.MessageParam => {
    if (!record(item) || typeof item.content !== "string" || (item.role !== "user" && item.role !== "assistant"))
      throw new Error("invalid_run_input");
    return { role: item.role, content: item.content };
  });
  const reasoning = record(request.reasoning) ? request.reasoning : {};
  const text = record(request.text) && record(request.text.format) ? request.text.format : null;
  // A Claude model with thinking on can't be forced to use a tool, so a required search is an instruction
  // here; a reply without a completed search is refused by the research check and asked for once more.
  const searches = Array.isArray(request.tools) && request.tools.length > 0;
  const system = [typeof request.instructions === "string" ? request.instructions : "", searches ? SEARCH_FIRST : ""]
    .filter(Boolean)
    .join("\n\n");
  return {
    model: CLAUDE_MODELS[model].gatewayId,
    max_tokens: typeof request.max_output_tokens === "number" ? request.max_output_tokens : DEFAULT_MAX_TOKENS,
    ...(system ? { system } : {}),
    messages,
    thinking: { type: "adaptive", display: reasoning.summary ? "summarized" : "omitted" },
    output_config: {
      effort: reasoning.effort === "low" ? "low" : "medium",
      // Only the wire format: replies are checked by Embel's own schemas, never by the SDK's parser.
      ...(text ? { format: { type: "json_schema", schema: claudeSchema(text.schema) } } : {}),
    },
    ...(searches
      ? {
          tools: [
            {
              type: "web_search_20250305",
              name: "web_search",
              max_uses: typeof request.max_tool_calls === "number" ? request.max_tool_calls : 1,
            },
          ],
          tool_choice: { type: "auto" },
        }
      : {}),
  };
}

/** Anthropic accepts a part of JSON Schema: limits such as maxLength move into descriptions. */
function claudeSchema(schema: unknown): Record<string, unknown> {
  type Schema = Parameters<typeof jsonSchemaOutputFormat>[0];
  return jsonSchemaOutputFormat(schema as Schema).schema as Record<string, unknown>;
}

const MAX_SOURCES = 60;
const MAX_TITLE = 300;
/** The pages one completed search returned, or null when it failed (a failed search is not billed). */
function searchSources(content: unknown): { url: string; title?: string }[] | null {
  if (!Array.isArray(content)) return null;
  return content.slice(0, MAX_SOURCES).flatMap((item) => {
    if (!record(item) || item.type !== "web_search_result" || typeof item.url !== "string") return [];
    const title = typeof item.title === "string" ? item.title.trim().slice(0, MAX_TITLE) : "";
    return [{ url: item.url, ...(title ? { title } : {}) }];
  });
}

const COMPLETED = new Set(["end_turn", "stop_sequence", "refusal", "schema_enforcement_failed"]);
const count = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0);

/** A Claude message, finished or stopped part way, in the reply shape Strategy and Naming check. */
export function claudeReply(message: Anthropic.Message, requestId: string | null, stopped = false): BackgroundResponse {
  const output: Record<string, unknown>[] = [];
  let answer: string | null = null;
  for (const block of message.content) {
    if (block.type === "thinking" && block.thinking)
      output.push({ type: "reasoning", summary: [{ type: "summary_text", text: block.thinking }] });
    else if (block.type === "web_search_tool_result") {
      const sources = searchSources(block.content);
      if (sources) output.push({ type: "web_search_call", status: "completed", action: { type: "search", sources } });
    }
    // Text before a search is a remark; the JSON answer is the last text of the message.
    else if (block.type === "text") answer = block.text;
  }
  const status = stopped ? "cancelled" : COMPLETED.has(message.stop_reason ?? "") ? "completed" : "incomplete";
  const refused = message.stop_reason === "refusal";
  // A reply that broke the schema is discarded, as Anthropic asks; the empty text fails the JSON check.
  if (message.stop_reason === "schema_enforcement_failed") answer = "";
  if (refused || answer !== null)
    output.push({
      type: "message",
      role: "assistant",
      status,
      content: [refused ? { type: "refusal" } : { type: "output_text", text: answer }],
    });
  const cached = count(message.usage.cache_read_input_tokens),
    written = count(message.usage.cache_creation_input_tokens);
  const inputTokens = count(message.usage.input_tokens) + cached + written,
    outputTokens = count(message.usage.output_tokens);
  return {
    id: message.id,
    status,
    requestId,
    body: {
      id: message.id,
      model: claudeModelId(message.model) ?? message.model,
      status,
      service_tier: "default",
      output,
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        total_tokens: inputTokens + outputTokens,
        input_tokens_details: { cached_tokens: cached, cache_write_tokens: written },
      },
    },
  };
}
