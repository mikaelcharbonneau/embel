import { z } from "zod";

/*
 * Embel's thoughts: the summaries of its reasoning that OpenAI writes while the model thinks
 * (Responses API, `reasoning.summary: "auto"`). They are the model's own summaries, never its raw
 * reasoning, and are shown in the conversation's thinking panel ("Thought for 12 seconds").
 *
 * A Strategy run saves them as output `thoughts.<attempt>` (docs/generation-engine.md). They are
 * model text: display them as plain text, never as markup.
 */

const MAX_PARTS = 16;
const MAX_TITLE = 160;
const MAX_TEXT = 2_000;

export const thoughtPartSchema = z.strictObject({
  title: z.string().max(MAX_TITLE).nullable(),
  text: z.string().max(MAX_TEXT),
});
export const runThoughtsSchema = z.strictObject({
  version: z.literal(1),
  parts: z.array(thoughtPartSchema).max(MAX_PARTS),
});
export type ThoughtPart = z.infer<typeof thoughtPartSchema>;
export type RunThoughts = z.infer<typeof runThoughtsSchema>;

/** One summary as OpenAI writes it: an optional bold first line ("**Comparing brands**") and its text. */
export function thoughtPart(raw: string): ThoughtPart | null {
  const trimmed = raw.replace(/\r\n?/gu, "\n").trim();
  if (!trimmed) return null;
  // While a summary is still being written its bold first line may not be closed yet.
  const heading = /^\*\*([^*\n]{1,200})(?:\*\*\s*(?:\n+|$)|$)/u.exec(trimmed);
  const title = heading ? heading[1]!.trim().slice(0, MAX_TITLE) : null;
  const text = (heading ? trimmed.slice(heading[0].length) : trimmed)
    .replace(/\*\*([^*\n]+)\*\*/gu, "$1")
    .trim()
    .slice(0, MAX_TEXT);
  return title || text ? { title: title || null, text } : null;
}

/** The thoughts in a Responses API reply body (its reasoning items' summaries), or null when it has none. */
export function thoughtsFromResponse(body: unknown): RunThoughts | null {
  const output = body && typeof body === "object" ? (body as { output?: unknown }).output : undefined;
  if (!Array.isArray(output)) return null;
  const parts: ThoughtPart[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object" || (item as { type?: unknown }).type !== "reasoning") continue;
    const summary = (item as { summary?: unknown }).summary;
    if (!Array.isArray(summary)) continue;
    for (const entry of summary) {
      const text = entry && typeof entry === "object" ? (entry as { text?: unknown }).text : undefined;
      const part = typeof text === "string" ? thoughtPart(text) : null;
      if (part && parts.length < MAX_PARTS) parts.push(part);
    }
  }
  return parts.length ? { version: 1, parts } : null;
}

const THOUGHTS_KEY = /^thoughts\.([1-9][0-9]?)$/u;

/** A run's latest thoughts, from its outputs (the last attempt that saved any). */
export function latestRunThoughts(outputs: ReadonlyArray<{ key: string; output: unknown }>): RunThoughts | null {
  let best: { attempt: number; thoughts: RunThoughts } | null = null;
  for (const output of outputs) {
    const match = THOUGHTS_KEY.exec(output.key);
    if (!match) continue;
    const parsed = runThoughtsSchema.safeParse(output.output);
    const attempt = Number(match[1]);
    if (parsed.success && (!best || attempt > best.attempt)) best = { attempt, thoughts: parsed.data };
  }
  return best?.thoughts ?? null;
}

/** Whole seconds between a run's start and end, at least 1; null while it has not finished. */
export function thoughtSeconds(createdAt: string, finishedAt: string | null): number | null {
  if (!finishedAt) return null;
  const ms = Date.parse(finishedAt) - Date.parse(createdAt);
  return Number.isFinite(ms) ? Math.max(1, Math.round(ms / 1000)) : null;
}

/** "Thought for 12 seconds", "Thought for 2 minutes". */
export function thoughtDurationLabel(seconds: number | null): string {
  if (seconds === null) return "Thought";
  if (seconds < 60) return `Thought for ${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.round(seconds / 60);
  return `Thought for ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/**
 * Embel's thoughts as they stream in (Responses API events `response.reasoning_summary_*`), one summary per
 * reasoning item and summary index, in the order they started. Plain data, so a workflow can carry it between steps.
 */
export type LiveThoughtText = { key: string; text: string };
export function addThoughtEvent(texts: LiveThoughtText[], event: { type: string; data: Record<string, unknown> }) {
  if (!event.type.startsWith("response.reasoning_summary_")) return false;
  const item = typeof event.data.item_id === "string" ? event.data.item_id : "";
  const index = typeof event.data.summary_index === "number" ? event.data.summary_index : 0;
  const key = `${item}:${index}`;
  let entry = texts.find((text) => text.key === key);
  if (!entry) {
    if (texts.length >= MAX_PARTS) return false;
    entry = { key, text: "" };
    texts.push(entry);
  }
  if (event.type === "response.reasoning_summary_text.delta" && typeof event.data.delta === "string")
    entry.text = (entry.text + event.data.delta).slice(0, MAX_TEXT + MAX_TITLE + 8);
  else if (event.type === "response.reasoning_summary_text.done" && typeof event.data.text === "string")
    entry.text = event.data.text.slice(0, MAX_TEXT + MAX_TITLE + 8);
  else return false;
  return true;
}
export function liveThoughts(texts: readonly LiveThoughtText[]): RunThoughts | null {
  const parts = texts.flatMap((text) => thoughtPart(text.text) ?? []);
  return parts.length ? { version: 1, parts } : null;
}
