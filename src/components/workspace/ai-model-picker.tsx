"use client";

import type { AiModelChoice, AiModelOption } from "@/domain/ai-models";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { chooseAiModel, useAiModelChoice } from "./ai-model-choice";
import type { VerifiedAccount } from "./account-session";

/** What a model is, and what it costs when that is more than a step's usual credits. */
const detail = (option: AiModelOption) =>
  option.creditMultiplier > 1 ? `${option.description} · ${option.creditMultiplier}× the credits` : option.description;

/** Providers in the order the server lists their models, each under its own name. */
function menuItems(options: readonly AiModelOption[], choice: AiModelChoice): MenuItem[] {
  return options.flatMap((option, index) => [
    ...(index > 0 && options[index - 1]!.provider !== option.provider
      ? [{ kind: "separator" as const }, { kind: "label" as const, label: option.provider }]
      : []),
    {
      kind: "choice" as const,
      label: option.name,
      detail: detail(option),
      checked: option.id === choice,
      onSelect: () => chooseAiModel(option.id),
    },
  ]);
}

/**
 * Which AI model answers next, in the reply box and Home's prompt box. Nothing shows while Embel's default is
 * the only model. The reply box sits low on the screen and can be moved, so the menu opens to the side with room.
 */
export function AiModelPicker({ account }: { account: VerifiedAccount | null }) {
  const { options, choice } = useAiModelChoice(account);
  const chosen = options.find((option) => option.id === choice);
  if (!account || options.length < 2 || !chosen) return null;
  return (
    <Menu
      className="ai-model-picker"
      label="AI model"
      align="start"
      flip
      items={menuItems(options, choice)}
      trigger={(props) => (
        <Button {...props} variant="quiet" size="sm" className="ai-model-picker__trigger">
          <span className="e-sr">AI model: </span>
          <span className="ai-model-picker__name">{chosen.name}</span>
          <Icon name="chevron-down" size="sm" />
        </Button>
      )}
    />
  );
}
