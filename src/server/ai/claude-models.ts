import "server-only";
import { AI_MODEL_IDS, type AiModelId } from "../../domain/ai-models";

// The Claude models people can choose, reached through Vercel AI Gateway, which bills
// Anthropic's own prices. Ids and prices checked 2026-12-23:
// https://platform.claude.com/docs/en/about-claude/pricing and https://vercel.com/ai-gateway/models
export const CLAUDE_PRICING_VERSION = "2026-12-23";

export type ClaudePrices = {
  inputMicrousdPerMillionTokens: number;
  cachedInputMicrousdPerMillionTokens: number;
  cacheWriteMicrousdPerMillionTokens: number;
  outputMicrousdPerMillionTokens: number;
  /** Prompts above this many tokens cost `multiplier` times every rate; null when the price is flat. */
  longPrompt: { aboveInputTokens: number; multiplier: number } | null;
};
type ClaudeModel = { gatewayId: string; prices: ClaudePrices };

export const CLAUDE_MODELS: Readonly<Record<AiModelId, ClaudeModel>> = Object.freeze({
  "claude-haiku-5-5": {
    gatewayId: "anthropic/claude-haiku-5.5",
    prices: {
      inputMicrousdPerMillionTokens: 100_000,
      cachedInputMicrousdPerMillionTokens: 10_000,
      cacheWriteMicrousdPerMillionTokens: 125_000,
      outputMicrousdPerMillionTokens: 500_000,
      longPrompt: { aboveInputTokens: 100_000, multiplier: 5 },
    },
  },
  "claude-sonnet-5-6": {
    gatewayId: "anthropic/claude-sonnet-5.6",
    prices: {
      inputMicrousdPerMillionTokens: 2_000_000,
      cachedInputMicrousdPerMillionTokens: 100_000,
      cacheWriteMicrousdPerMillionTokens: 2_500_000,
      outputMicrousdPerMillionTokens: 10_000_000,
      longPrompt: null,
    },
  },
  "claude-opus-5-6": {
    gatewayId: "anthropic/claude-opus-5.6",
    prices: {
      inputMicrousdPerMillionTokens: 4_000_000,
      cachedInputMicrousdPerMillionTokens: 200_000,
      cacheWriteMicrousdPerMillionTokens: 5_000_000,
      outputMicrousdPerMillionTokens: 20_000_000,
      longPrompt: null,
    },
  },
});
/** $10 per 1,000 web searches; a search that failed is not billed. */
export const CLAUDE_WEB_SEARCH_MICROUSD = 10_000;

/** The Embel id of the model a reply names: "anthropic/claude-sonnet-5.6", "claude-sonnet-5-6"
 * and a dated "claude-sonnet-5-6-20261201" are the same model. Null for any other. */
export function claudeModelId(name: unknown): AiModelId | null {
  if (typeof name !== "string") return null;
  const id = name
    .replace(/^anthropic\//u, "")
    .replaceAll(".", "-")
    .replace(/-\d{8}$/u, "");
  return AI_MODEL_IDS.find((model) => model === id) ?? null;
}

/** What a reply cost in microdollars, rounded up. Thinking is already part of the output tokens. */
export function claudeCostMicrousd(
  prices: ClaudePrices,
  usage: {
    input_tokens: number;
    output_tokens: number;
    input_tokens_details: { cached_tokens: number; cache_write_tokens: number };
  },
  searches = 0,
  searchMicrousd = CLAUDE_WEB_SEARCH_MICROUSD,
): number {
  const { cached_tokens: cached, cache_write_tokens: written } = usage.input_tokens_details;
  const long = prices.longPrompt !== null && usage.input_tokens > prices.longPrompt.aboveInputTokens;
  const numerator =
    (BigInt(usage.input_tokens - cached - written) * BigInt(prices.inputMicrousdPerMillionTokens) +
      BigInt(cached) * BigInt(prices.cachedInputMicrousdPerMillionTokens) +
      BigInt(written) * BigInt(prices.cacheWriteMicrousdPerMillionTokens) +
      BigInt(usage.output_tokens) * BigInt(prices.outputMicrousdPerMillionTokens)) *
    BigInt(long ? prices.longPrompt!.multiplier : 1);
  return Number((numerator + 999_999n) / 1_000_000n) + searches * searchMicrousd;
}
