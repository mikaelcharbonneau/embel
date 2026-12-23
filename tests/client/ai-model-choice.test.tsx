// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_MODEL_IDS, aiModelOptions, aiModelsResponseSchema } from "@/domain/ai-models";
import type { VerifiedAccount } from "@/components/workspace/account-session";

// The menu that chooses the AI model, and the choice every request reads (docs/ai-models.md). Synthetic answers only.
const account: VerifiedAccount = {
  status: "ready",
  userId: "aaaaaaaa-1111-4111-8111-111111111111",
  workspaceId: "aaaaaaaa-1111-4111-8111-111111111111",
  generation: 1,
};
const list = (...ids: string[]) =>
  aiModelOptions(
    AI_MODEL_IDS.map((id) => ({
      id,
      creditMultiplier: id === "claude-opus-5-6" ? 2 : 1,
      enabled: ids.length === 0 || ids.includes(id),
    })),
  );
let root: Root, host: HTMLDivElement, answer: () => Response, fetcher: ReturnType<typeof vi.fn>;
/** The module keeps the choice for the whole tab, so each test loads its own copy, as a new tab would. */
async function tab() {
  vi.resetModules();
  const [choice, { AiModelPicker }] = await Promise.all([
    import("@/components/workspace/ai-model-choice"),
    import("@/components/workspace/ai-model-picker"),
  ]);
  const show = (who: VerifiedAccount | null = account) =>
    act(async () => root.render(createElement(AiModelPicker, { account: who })));
  return { ...choice, show };
}
const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
const rows = () => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
const open = () => act(async () => trigger()!.click());
const pick = async (name: string) => {
  await open();
  await act(async () =>
    rows()
      .find((row) => row.textContent!.startsWith(name))!
      .click(),
  );
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  answer = () => Response.json({ models: list() });
  fetcher = vi.fn(async () => answer());
  vi.stubGlobal("fetch", fetcher);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the AI model menu", () => {
  it("groups the models by provider, marks the one in use and says which cost more credits", async () => {
    const { show } = await tab();
    await show();
    expect(trigger()!.textContent).toBe("AI model: Embel default");
    await open();
    expect(rows().map((row) => row.textContent)).toEqual([
      "Embel defaultOpenAI’s GPT models",
      "Claude Haiku 5.5Quickest replies",
      "Claude Sonnet 5.6Balanced for most brands",
      "Claude Opus 5.6Most thoughtful · 2× the credits",
    ]);
    expect(rows().map((row) => row.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false"]);
    expect(host.querySelector(".e-menu__label")!.textContent).toBe("Anthropic");
    expect(host.textContent).not.toMatch(/\$/u);
  });

  it("names the chosen model in the next request and remembers it in this browser", async () => {
    const first = await tab();
    await first.show();
    expect(first.chosenAiModel()).toEqual({});
    await pick("Claude Sonnet 5.6");
    expect(trigger()!.textContent).toBe("AI model: Claude Sonnet 5.6");
    expect(first.chosenAiModel()).toEqual({ model: "claude-sonnet-5-6" });
    // A new tab knows the choice before the list has arrived.
    const second = await tab();
    expect(second.chosenAiModel()).toEqual({ model: "claude-sonnet-5-6" });
    await second.show();
    await pick("Embel default");
    expect(second.chosenAiModel()).toEqual({});
    expect((await tab()).chosenAiModel()).toEqual({});
  });

  it("stays out of the way when there is nothing to choose, nobody signed in or no answer", async () => {
    answer = () => Response.json({ models: list("none") });
    const single = await tab();
    await single.show();
    expect(trigger()).toBeNull();
    fetcher.mockClear();
    const signedOut = await tab();
    await signedOut.show(null);
    expect(fetcher).not.toHaveBeenCalled();
    expect(trigger()).toBeNull();
    answer = () => new Response(null, { status: 503 });
    const failed = await tab();
    await failed.show();
    expect(trigger()).toBeNull();
  });

  it("uses the default for a remembered model that is no longer offered, and ignores anything it doesn't know", async () => {
    window.localStorage.setItem("embel-ai-model", "claude-opus-5-6");
    answer = () => Response.json({ models: list("claude-sonnet-5-6") });
    const gone = await tab();
    await gone.show();
    expect(trigger()!.textContent).toBe("AI model: Embel default");
    expect(gone.chosenAiModel()).toEqual({});
    window.localStorage.setItem("embel-ai-model", "gpt-imaginary");
    expect((await tab()).chosenAiModel()).toEqual({});
  });

  it("goes back to the default and reads the list again after the server refused the model", async () => {
    const choice = await tab();
    await choice.show();
    await pick("Claude Opus 5.6");
    answer = () => Response.json({ models: list("claude-sonnet-5-6") });
    await act(async () => choice.dropAiModel());
    expect(choice.chosenAiModel()).toEqual({});
    expect(fetcher).toHaveBeenCalledTimes(2);
    await open();
    expect(rows()).toHaveLength(2);
  });

  it("still holds the choice in a browser that blocks storage", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const choice = await tab();
    await choice.show();
    await pick("Claude Haiku 5.5");
    expect(choice.chosenAiModel()).toEqual({ model: "claude-haiku-5-5" });
    vi.restoreAllMocks();
  });
});

describe("the list the apps read", () => {
  it("carries its own words and at least Embel's default", () => {
    expect(aiModelsResponseSchema.safeParse({ models: list() }).success).toBe(true);
    expect(aiModelsResponseSchema.safeParse({ models: [] }).success).toBe(false);
  });
});
