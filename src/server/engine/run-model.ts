/**
 * Whether a run's frozen input asks for a Claude model. No imports and no Node APIs: the
 * "use workflow" files load this module inside the workflow sandbox (as stop-check.ts).
 * The steps validate the exact model again before any paid call.
 */
export function usesClaude(input: Readonly<Record<string, unknown>>): boolean {
  return typeof input.model === "string" && input.model.startsWith("claude-");
}
