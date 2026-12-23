import { z } from "zod";

/*
 * The AI models a person can choose for the brand conversation and name ideas
 * (docs/ai-models.md). A run without a choice uses Embel's default, OpenAI's GPT models.
 *
 * To add a model: one entry here, its gateway id and prices in src/server/ai/claude-models.ts,
 * and a row in fluid_private.generation_models (credits and the on/off switch).
 */
export const AI_MODEL_IDS = ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6"] as const;
export const aiModelIdSchema = z.enum(AI_MODEL_IDS);
export type AiModelId = z.infer<typeof aiModelIdSchema>;

/** How the menu names "no choice". It is never sent with a request or saved in a run. */
export const DEFAULT_AI_MODEL = "default";
export type AiModelChoice = AiModelId | typeof DEFAULT_AI_MODEL;

type ModelCopy = { name: string; provider: string; description: string };
export const AI_MODEL_COPY: Readonly<Record<AiModelChoice, ModelCopy>> = Object.freeze({
  [DEFAULT_AI_MODEL]: { name: "Embel default", provider: "OpenAI", description: "OpenAI’s GPT models" },
  "claude-haiku-5-5": { name: "Claude Haiku 5.5", provider: "Anthropic", description: "Quickest replies" },
  "claude-sonnet-5-6": { name: "Claude Sonnet 5.6", provider: "Anthropic", description: "Balanced for most brands" },
  "claude-opus-5-6": { name: "Claude Opus 5.6", provider: "Anthropic", description: "Most thoughtful" },
});

/**
 * One row of the menu, as `GET /api/models` sends it to the web app and to the iPhone, iPad, Mac
 * and Android apps. The words come from here, so an app that is older than a new model still shows
 * it; `creditMultiplier` is how many times a step's usual credits the model uses.
 */
export const aiModelOptionSchema = z.object({
  id: z.enum([DEFAULT_AI_MODEL, ...AI_MODEL_IDS]),
  name: z.string().min(1).max(80),
  provider: z.string().min(1).max(80),
  description: z.string().min(1).max(160),
  creditMultiplier: z.number().int().min(1).max(20),
});
export type AiModelOption = z.infer<typeof aiModelOptionSchema>;
export const aiModelsResponseSchema = z.object({ models: z.array(aiModelOptionSchema).min(1).max(20) });

/** The menu's rows: the default first, then each model the database has switched on, in this file's order. */
export function aiModelOptions(
  enabled: readonly { id: string; creditMultiplier: number; enabled: boolean }[],
): AiModelOption[] {
  return [
    { id: DEFAULT_AI_MODEL, ...AI_MODEL_COPY[DEFAULT_AI_MODEL], creditMultiplier: 1 },
    ...AI_MODEL_IDS.flatMap((id) => {
      const row = enabled.find((model) => model.id === id && model.enabled);
      return row ? [{ id, ...AI_MODEL_COPY[id], creditMultiplier: row.creditMultiplier }] : [];
    }),
  ];
}
