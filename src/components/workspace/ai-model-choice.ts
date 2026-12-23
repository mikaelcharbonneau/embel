import { useEffect, useSyncExternalStore } from "react";
import {
  aiModelIdSchema,
  aiModelsResponseSchema,
  DEFAULT_AI_MODEL,
  type AiModelChoice,
  type AiModelId,
  type AiModelOption,
} from "@/domain/ai-models";
import type { VerifiedAccount } from "./account-session";
import { boundedAccountRequest } from "./bounded-account-request";

/*
 * The AI model a person picked for the brand conversation and name ideas (docs/ai-models.md).
 * The choice is remembered in this browser and holds for every brand until it is changed;
 * each request reads it when it is sent, so work that already started keeps its model.
 */
const STORAGE_KEY = "embel-ai-model";
export const AI_MODEL_UNAVAILABLE =
  "That AI model isn’t available right now, so Embel is back on its default. No credits were used.";

type Snapshot = {
  choice: AiModelChoice;
  /** What the server offers this person now; null until it has answered. */
  options: readonly AiModelOption[] | null;
};
const initial: Snapshot = { choice: DEFAULT_AI_MODEL, options: null };
let snapshot: Snapshot | null = null;
const listeners = new Set<() => void>();

/** Storage may be unavailable (private windows, blocked site data); the choice then lasts as long as the tab. */
function readChoice(): AiModelChoice {
  try {
    const stored = aiModelIdSchema.safeParse(window.localStorage.getItem(STORAGE_KEY));
    return stored.success ? stored.data : DEFAULT_AI_MODEL;
  } catch {
    return DEFAULT_AI_MODEL;
  }
}
function current(): Snapshot {
  snapshot ??= { choice: typeof window === "undefined" ? DEFAULT_AI_MODEL : readChoice(), options: null };
  return snapshot;
}
function publish(next: Partial<Snapshot>) {
  snapshot = { ...current(), ...next };
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function chooseAiModel(choice: AiModelChoice) {
  try {
    if (choice === DEFAULT_AI_MODEL) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Not remembered in this browser; the choice still holds in this tab.
  }
  publish({ choice });
}

/** The choice that is really offered: one the server no longer lists counts as the default, as the picker shows. */
const offered = ({ choice, options }: Snapshot): AiModelChoice =>
  options && !options.some((option) => option.id === choice) ? DEFAULT_AI_MODEL : choice;

/** The part of a request that names the model: nothing for Embel's default. */
export function chosenAiModel(): { model?: AiModelId } {
  const choice = offered(current());
  return choice === DEFAULT_AI_MODEL ? {} : { model: choice };
}

/** The server refused the model (it was switched off): go back to the default, so trying again works. */
export function dropAiModel() {
  chooseAiModel(DEFAULT_AI_MODEL);
  publish({ options: null });
}

/** The models the picker offers and the one in use. Reads the list once per screen that shows a picker. */
export function useAiModelChoice(account: VerifiedAccount | null) {
  const { choice, options } = useSyncExternalStore(subscribe, current, () => initial);
  const missing = options === null;
  useEffect(() => {
    if (!account || !missing) return;
    const controller = new AbortController();
    boundedAccountRequest("/api/models", aiModelsResponseSchema, { signal: controller.signal }).then(
      ({ models }) => publish({ options: models }),
      // Without a list there is no picker; requests still carry the remembered choice and the server checks it.
      () => undefined,
    );
    return () => controller.abort();
  }, [account, missing]);
  return { options: options ?? [], choice: offered({ choice, options }) };
}
