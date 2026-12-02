// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountGuidedInterview } from "@/components/workspace/account-guided-interview";
import type { AccountWorkspace } from "@/components/workspace/account-draft-memory";
import { initialGuidedContext } from "@/components/workspace/guided-interview-client";
import { accountProjectDraft } from "@/components/workspace/project-draft-adapter";
import type { GuidedStage } from "@/domain/guided-interview";
import type { ContextSnapshot } from "@/domain/projects";
import { accountProjectSchema } from "@/domain/project-api";
import { strategyJobSchema, type StrategyJob, type StrategyOverview } from "@/domain/strategy-jobs";

// The question attached to the reply box (December 1 design): its options appear only once they are ready, a
// single-choice question answers with its click, several choices go out with Send, and the slogan is typed in the
// reply box. Synthetic fixtures only; no network or AI calls.
const strategy = vi.hoisted(() => ({
  overview: null as StrategyOverview | null,
  pending: false,
  readError: null as string | null,
  actionError: null as string | null,
  refresh: vi.fn(),
  enqueue: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("@/components/workspace/use-strategy-jobs", async () => {
  const { withStrategyView } = await import("./guided-strategy-hook");
  return { useStrategyJobs: () => withStrategyView(strategy) };
});
vi.mock("@/components/workspace/project-progress", () => ({ useProjectProgress: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/naming/project-naming-workspace", () => ({ ProjectNamingWorkspace: () => null }));

const account = {
  status: "ready" as const,
  userId: "aaaaaaaa-4444-4444-8444-444444444444",
  workspaceId: "aaaaaaaa-4444-4444-8444-444444444444",
  generation: 1,
};
const projectId = "bbbbbbbb-4444-4444-8444-444444444444",
  when = "2026-12-01T10:00:00Z";
let root: Root, host: HTMLDivElement, workspace: AccountWorkspace, saveLabel: string;
const saveContext = vi.fn();

async function render() {
  await act(async () =>
    root.render(
      createElement(AccountGuidedInterview, {
        account,
        workspace,
        busy: false,
        saveContext,
        storage: { kind: "account", saveLabel, onUpdate: () => false },
      }),
    ),
  );
}
/** A project whose conversation is at `stage`, with one open turn there (a reply to a typed message). */
function projectAt(stage: GuidedStage) {
  const project = accountProjectSchema.parse({
    id: projectId,
    owner_id: account.userId,
    title: "Cedar",
    scope: "complete_brand",
    current_revision: 2,
    created_at: when,
    context: { description: "A neighborhood kitchen" },
  });
  const context = initialGuidedContext(project.context, 1, when),
    interview = context.intake.guidedInterview!;
  const saved = {
    ...project,
    context: {
      ...context,
      ...(stage === "slogan" ? { selectedName: "Cedar" } : {}),
      intake: {
        ...context.intake,
        guidedInterview: {
          ...interview,
          stage,
          turns:
            stage === "competitors"
              ? interview.turns
              : [
                  ...interview.turns,
                  {
                    id: `${stage}-turn`,
                    userMessageId: interview.turns[0]!.userMessageId,
                    stage,
                    purpose: "message" as const,
                    inputRevision: 2,
                  },
                ],
        },
      },
    },
  };
  workspace = { ownerId: account.userId, generation: 1, saved, draft: accountProjectDraft(saved), conflict: false };
}
function job(state: "running" | "succeeded", guidance?: Record<string, unknown>): StrategyJob {
  const turn = workspace.saved.context.intake.guidedInterview!.turns.at(-1)!;
  const operation = turn.purpose === "message" ? "strategy.reformulate" : `strategy.${turn.stage}`;
  return strategyJobSchema.parse({
    id: "cccccccc-4444-4444-8444-444444444444",
    owner_id: account.userId,
    project_id: projectId,
    operation,
    input_revision: turn.inputRevision,
    state,
    progress: state === "succeeded" ? 100 : 10,
    reserved_cost_microusd: 100000,
    actual_cost_microusd: state === "succeeded" ? 1000 : 0,
    error_code: null,
    cancel_requested_at: null,
    created_at: when,
    finished_at: state === "succeeded" ? when : null,
    results:
      state === "succeeded"
        ? [
            {
              stepKey: "guided-result",
              output: {
                version: 1,
                provider: "openai",
                model: "fixture",
                responseId: "fixture",
                requestId: null,
                generatedAt: when,
                usage: {
                  inputTokens: 1,
                  outputTokens: 1,
                  cachedInputTokens: 0,
                  cacheWriteInputTokens: 0,
                  webSearchCalls: 0,
                },
                operation,
                proposal:
                  operation === "strategy.competitors"
                    ? { message: "Synthetic", competitors: [] }
                    : { message: "Synthetic", activity: "", offering: "", knownAudience: "", questions: [] },
                guidance: { turnId: turn.id, stage: turn.stage, kind: "choices", ...guidance },
              },
            },
          ]
        : [],
  });
}
const competitorOption = (id: string, name: string, recommended = false) => ({
  id,
  stage: "competitors",
  label: name,
  description: "A synthetic competitor.",
  recommended,
  recommendationReason: recommended ? "Similar service" : null,
  payload: {
    id,
    name,
    relevance: "Similar service",
    origin: "research",
    selected: false,
    sources: [{ url: "https://example.com", title: "Fixture", retrievedAt: when }],
  },
});
const competitors = {
  message: "Compare these businesses.",
  question: "Which competitors should we keep in mind?",
  selectionMode: "multiple",
  options: [
    competitorOption("dddddddd-4444-4444-8444-444444444441", "First Studio", true),
    competitorOption("dddddddd-4444-4444-8444-444444444442", "Second Studio"),
  ],
};
const positioningOption = (id: string, angle: string) => ({
  id,
  stage: "positioning",
  label: angle,
  description: "A synthetic angle.",
  recommended: true,
  recommendationReason: "It fits.",
  payload: { angle, statement: `${angle} for neighbours.`, why: "It fits.", leads: ["Local"] },
});
const positioning = {
  message: "Here are three ways to stand apart.",
  question: "Which positioning fits best?",
  selectionMode: "single",
  options: [positioningOption("angle-1", "The corner kitchen"), positioningOption("angle-2", "Slow food, fast")],
};
const slogans = {
  message: "A slogan is optional.",
  question: "Which slogan do you like?",
  selectionMode: "single",
  options: ["Cooked next door", "Your table, nearby"].map((slogan, index) => ({
    id: `slogan-${index}`,
    stage: "slogan",
    label: slogan,
    description: "A synthetic line.",
    recommended: index === 0,
    recommendationReason: index === 0 ? "Short." : null,
    payload: { slogan },
  })),
};

const dock = () => host.querySelector<HTMLElement>("[data-conversation-dock]")!;
const log = () => host.querySelector<HTMLElement>('[role="log"]')!;
const send = () => host.querySelector<HTMLButtonElement>('form[aria-label="Reply"] button[type="submit"]');
function option(name: string) {
  return [...host.querySelectorAll<HTMLInputElement>(".reply-question input")].find((input) =>
    input.closest("label")?.textContent?.includes(name),
  )!;
}
const replyText = () => host.querySelector<HTMLTextAreaElement>('form[aria-label="Reply"] textarea')!;
async function type(text: string) {
  const textarea = replyText();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** Holds every save until the test releases it. */
function holdSaves() {
  const releases: ((value: AccountWorkspace | null) => void)[] = [];
  saveContext.mockImplementation(() => new Promise((resolve) => releases.push(resolve)));
  return releases;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true })),
  );
  HTMLElement.prototype.scrollTo = vi.fn();
  saveContext.mockReset();
  strategy.enqueue.mockReset();
  saveLabel = "Saved";
  strategy.overview = {
    availability: {
      status: "available",
      operations: (["strategy.reformulate", "strategy.competitors"] as const).map((operation) => ({
        operation,
        maximumCostMicrousd: 100000,
        interviewVersion: 1,
      })),
    },
    jobs: [],
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the question attached to the reply box", () => {
  it("shows no options while Embel researches, then attaches them to the reply box, outside the log", async () => {
    projectAt("competitors");
    strategy.overview!.jobs = [job("running")];
    await render();
    expect(log().textContent).toContain("Researching your competitors");
    expect(dock().querySelector("fieldset")).toBeNull();
    expect(dock().querySelector(".reply-question:not(:empty)")).toBeNull();
    expect(host.querySelector('[aria-label="Researching competitors"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Stop research"]')).not.toBeNull();
    strategy.overview!.jobs = [job("succeeded", competitors)];
    await render();
    const group = dock().querySelector("fieldset")!;
    expect(group.querySelector("legend")!.textContent).toBe("Which competitors should we keep in mind?");
    expect(log().contains(group)).toBe(false);
    expect(group.closest(".reply-question")!.querySelector(".reply-question__title")!.textContent).toBe(
      "Which competitors should we keep in mind?",
    );
    expect(dock().querySelector(".reply-question__meta")!.textContent).toBe("0 of 20 selected");
    expect(
      [...dock().querySelectorAll(".reply-question__foot button")]
        .filter((item) => !item.closest("[hidden]"))
        .map((item) => item.textContent),
    ).toEqual(["Add a competitor", "Suggest more"]);
  });

  it("keeps Send for several choices: choosing saves nothing until Continue", async () => {
    projectAt("competitors");
    strategy.overview!.jobs = [job("succeeded", competitors)];
    await render();
    expect(send()!.disabled).toBe(true);
    await act(async () => option("First Studio").click());
    await act(async () => option("Second Studio").click());
    expect(saveContext).not.toHaveBeenCalled();
    expect(dock().querySelector(".reply-question__meta")!.textContent).toBe("2 of 20 selected");
    expect(send()!.getAttribute("aria-label")).toBe("Continue to Audience");
    holdSaves();
    await act(async () => send()!.click());
    expect(saveContext).toHaveBeenCalledOnce();
    const answer = (saveContext.mock.calls[0]![0] as ContextSnapshot).intake.guidedInterview!.answers.at(-1)!;
    expect(answer).toMatchObject({ stage: "competitors", optionIds: competitors.options.map((item) => item.id) });
  });

  it("answers a single-choice question with one click, once, through the same confirmation as Send", async () => {
    projectAt("positioning");
    strategy.overview!.jobs = [job("succeeded", positioning)];
    await render();
    expect(dock().querySelector(".reply-question__meta")).toBeNull();
    const releases = holdSaves();
    await act(async () => option("The corner kitchen").click());
    expect(saveContext).toHaveBeenCalledOnce();
    const saved = saveContext.mock.calls[0]![0] as ContextSnapshot;
    expect(saved.intake.guidedInterview!.answers.at(-1)).toMatchObject({
      stage: "positioning",
      turnId: "positioning-turn",
      optionIds: ["angle-1"],
    });
    expect(saveContext.mock.calls[0]![1]).toEqual({ selection: { turnId: "positioning-turn", ids: ["angle-1"] } });
    // While it saves, nothing else is answered, by a second click or by Send.
    expect(option("Slow food, fast").disabled).toBe(true);
    await act(async () => option("Slow food, fast").click());
    await act(async () => send()?.click());
    expect(saveContext).toHaveBeenCalledOnce();
    await act(async () => releases[0]!(null));
  });

  it("does not answer while a turn is pending", async () => {
    projectAt("positioning");
    strategy.pending = true;
    strategy.overview!.jobs = [job("succeeded", positioning)];
    try {
      await render();
      const choice = option("The corner kitchen");
      if (choice) await act(async () => choice.click());
      expect(saveContext).not.toHaveBeenCalled();
    } finally {
      strategy.pending = false;
    }
  });
});

describe("the slogan", () => {
  beforeEach(() => projectAt("slogan"));

  it("offers the lines on the reply box with More slogans, and no field or Skip button of its own", async () => {
    strategy.overview!.jobs = [job("succeeded", slogans)];
    await render();
    expect(dock().querySelector("fieldset legend")!.textContent).toBe("Which slogan do you like?");
    expect([...dock().querySelectorAll(".reply-question__foot button")].map((item) => item.textContent)).toEqual([
      "More slogans",
    ]);
    expect(host.textContent).not.toContain("Or write your own");
    expect(host.textContent).not.toContain("Skip for now");
    expect(host.querySelector(".guided-slogan__preview")!.textContent).toContain("No slogan yet");
  });

  it("saves a line with one click", async () => {
    strategy.overview!.jobs = [job("succeeded", slogans)];
    await render();
    holdSaves();
    await act(async () => option("Your table, nearby").click());
    expect(saveContext).toHaveBeenCalledOnce();
    expect((saveContext.mock.calls[0]![0] as ContextSnapshot).intake.guidedInterview!.answers.at(-1)).toMatchObject({
      stage: "slogan",
      optionIds: ["slogan-1"],
    });
  });

  it("takes typed text as the person's own slogan, previews it, and refuses one that is too long", async () => {
    strategy.overview!.jobs = [job("succeeded", slogans)];
    await render();
    await type("Dinner, around the corner");
    expect(host.querySelector(".guided-slogan__preview")!.textContent).toContain("Dinner, around the corner");
    expect(send()!.getAttribute("aria-label")).toBe("Use this slogan");
    holdSaves();
    await act(async () => send()!.click());
    expect(saveContext).toHaveBeenCalledOnce();
    expect((saveContext.mock.calls[0]![0] as ContextSnapshot).intake.guidedInterview!.answers.at(-1)).toMatchObject({
      stage: "slogan",
      optionIds: [],
      customText: "Dinner, around the corner",
    });
  });

  it("refuses an own slogan over 120 characters with its reason", async () => {
    strategy.overview!.jobs = [job("succeeded", slogans)];
    await render();
    await type("x".repeat(121));
    await act(async () => send()!.click());
    expect(saveContext).not.toHaveBeenCalled();
    expect(host.textContent).toContain("A slogan can be up to 120 characters.");
    expect(replyText().value).toHaveLength(121);
  });

  it("sends a typed question to Embel instead", async () => {
    strategy.overview!.jobs = [job("succeeded", slogans)];
    await render();
    await type("Can it mention the garden?");
    expect(send()!.getAttribute("aria-label")).toBe("Send prompt");
    holdSaves();
    await act(async () => send()!.click());
    expect(saveContext).toHaveBeenCalledOnce();
    const context = saveContext.mock.calls[0]![0] as ContextSnapshot;
    expect(context.intake.guidedInterview!.answers.some((answer) => answer.stage === "slogan")).toBe(false);
    expect(context.intake.conversation!.at(-1)).toMatchObject({
      kind: "user_message",
      text: "Can it mention the garden?",
    });
  });

  it("skips the slogan with Send when nothing is typed or chosen", async () => {
    strategy.overview!.jobs = [job("succeeded", slogans)];
    await render();
    expect(send()!.getAttribute("aria-label")).toBe("Skip the slogan");
    holdSaves();
    await act(async () => send()!.click());
    expect(saveContext).toHaveBeenCalledOnce();
    expect((saveContext.mock.calls[0]![0] as ContextSnapshot).intake.guidedInterview!.answers.at(-1)).toMatchObject({
      stage: "slogan",
      optionIds: [],
      customText: null,
    });
  });
});

describe("the save status", () => {
  it("shows a save that is under way or did not go through by the reply box, and never says Saved", async () => {
    projectAt("competitors");
    strategy.overview!.jobs = [job("succeeded", competitors)];
    await render();
    expect(host.querySelector(".workspace-reply__notice")!.textContent).toBe("");
    saveLabel = "Changes not saved";
    await render();
    expect(host.querySelector('.workspace-reply__notice [role="status"]')!.textContent).toBe("Changes not saved");
    saveLabel = "Saving…";
    await render();
    expect(host.querySelector('.workspace-reply__notice [role="status"]')!.textContent).toBe("Saving…");
  });
});
