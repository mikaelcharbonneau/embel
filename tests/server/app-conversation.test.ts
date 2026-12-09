import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  appendProjectRevision: vi.fn(),
  listGenerations: vi.fn(),
  replyFeedback: vi.fn(),
}));
vi.mock("../../src/server/data/projects", () => ({
  getProject: mocks.getProject,
  appendProjectRevision: mocks.appendProjectRevision,
}));
vi.mock("../../src/server/engine/runs", () => ({ listGenerations: mocks.listGenerations }));
vi.mock("../../src/server/engine/start", () => ({ resumeUnstartedRuns: vi.fn() }));
vi.mock("../../src/server/data/reply-feedback", () => ({ replyFeedback: mocks.replyFeedback }));

import { guidedMessageContext, promptProjectInput } from "../../src/domain/guided-start";
import {
  advanceBrandTurn,
  answerBrandTurn,
  brandConversation,
  retryBrandTurn,
  sendBrandMessage,
} from "../../src/server/app/conversation";

const PROJECT = "33333333-3333-4333-8333-333333333333";
const auth = { userId: "u", workspaceId: "w", client: {} } as never;
const context = promptProjectInput("A skincare studio", "2026-12-07T00:00:00.000Z").context;
const turn = context.intake.guidedInterview!.turns[0]!;
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const competitor = (id: string, name: string) => ({
  id,
  label: name,
  description: `${name} sells skincare.`,
  recommended: true,
  recommendationReason: "A close match",
  stage: "competitors",
  payload: {
    id,
    name,
    url: `https://${name.toLowerCase()}.example`,
    relevance: "Same shoppers",
    selected: false,
    origin: "research",
    sources: [{ url: `https://${name.toLowerCase()}.example`, title: name, retrievedAt: "2026-12-07T00:00:00.000Z" }],
  },
});
const reply = {
  turnId: turn.id,
  stage: "competitors",
  kind: "choices",
  message: "Here are the closest competitors.",
  question: "Which ones matter?",
  selectionMode: "multiple",
  options: [competitor(A, "Alba"), competitor(B, "Brio")],
};
const run = (status: string, outputs: unknown[] = []) => ({
  id: "run-1",
  kind: "strategy.competitors",
  status,
  inputRevision: 1,
  outputs,
});
const sendContext = (text: string) => guidedMessageContext(context, text, 2, "2026-12-07T00:01:00.000Z");
const project = { id: PROJECT, title: "Untitled brand", current_revision: 1, context };

describe("the iPhone app's brand conversation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.replyFeedback.mockResolvedValue(new Map());
    mocks.getProject.mockResolvedValue(project);
    mocks.listGenerations.mockResolvedValue([]);
  });

  it("shows the first message and a turn that has not been asked for, with the website's request key", async () => {
    const view = await brandConversation(auth, PROJECT);
    expect(view.items).toEqual([
      expect.objectContaining({ kind: "user", text: "A skincare studio" }),
      {
        kind: "turn",
        id: turn.id,
        stage: "competitors",
        status: "not_started",
        reply: null,
        chosenOptionIds: null,
        thoughts: null,
        thoughtSeconds: null,
        feedback: null,
      },
    ]);
    expect(view.open).toEqual({
      turnId: turn.id,
      kind: "strategy.competitors",
      inputRevision: 1,
      idempotencyKey: `strategy.engine.v1:${PROJECT}:1:strategy.competitors`,
      next: "ask",
    });
  });

  it("reports a running run as working and a failed one as failed, never as an answer", async () => {
    mocks.listGenerations.mockResolvedValue([run("running")]);
    expect((await brandConversation(auth, PROJECT)).items[1]).toMatchObject({ status: "working", reply: null });
    mocks.listGenerations.mockResolvedValue([run("failed")]);
    expect((await brandConversation(auth, PROJECT)).items[1]).toMatchObject({ status: "failed", reply: null });
  });

  it("ignores a result made for another turn or another revision", async () => {
    const other = { ...reply, turnId: "44444444-4444-4444-8444-444444444444" };
    mocks.listGenerations.mockResolvedValue([run("succeeded", [{ key: "result", output: { guidance: other } }])]);
    expect((await brandConversation(auth, PROJECT)).items[1]).toMatchObject({ status: "failed", reply: null });
    mocks.listGenerations.mockResolvedValue([
      { ...run("succeeded", [{ key: "result", output: { guidance: reply } }]), inputRevision: 2 },
    ]);
    expect((await brandConversation(auth, PROJECT)).items[1]).toMatchObject({ status: "not_started" });
  });
});

describe("answering from the iPhone app", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.replyFeedback.mockResolvedValue(new Map());
    mocks.getProject.mockResolvedValue(project);
    mocks.listGenerations.mockResolvedValue([run("succeeded", [{ key: "result", output: { guidance: reply } }])]);
    mocks.appendProjectRevision.mockResolvedValue({});
  });

  it("saves the chosen competitors and opens the audience proposal at the next revision", async () => {
    await answerBrandTurn(auth, PROJECT, { turnId: turn.id, optionIds: [A], expectedRevision: 1 });
    const [, saved] = mocks.appendProjectRevision.mock.calls[0]!;
    expect(saved).toMatchObject({ projectId: PROJECT, expectedRevision: 1 });
    expect(saved.context.competitors).toEqual([expect.objectContaining({ name: "Alba", selected: true })]);
    expect(saved.context.competitorReviewComplete).toBe(true);
    expect(saved.context.intake.conversation.at(-1)).toMatchObject({ kind: "user_message", text: "Alba" });
    expect(saved.context.intake.guidedInterview.stage).toBe("audience");
    expect(saved.context.intake.guidedInterview.turns.at(-1)).toMatchObject({
      stage: "audience",
      purpose: "propose",
      inputRevision: 2,
    });
  });

  it("refuses a stale revision, an unknown turn, an unknown option and a turn Embel has not answered", async () => {
    const answer = (input: object) =>
      answerBrandTurn(auth, PROJECT, { turnId: turn.id, optionIds: [A], expectedRevision: 1, ...input });
    await expect(answer({ expectedRevision: 2 })).rejects.toMatchObject({ code: "conflict" });
    await expect(answer({ turnId: "44444444-4444-4444-8444-444444444444" })).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(answer({ optionIds: ["zz"] })).rejects.toMatchObject({ code: "invalid_input" });
    mocks.listGenerations.mockResolvedValue([run("running")]);
    await expect(answer({})).rejects.toMatchObject({ code: "conflict" });
    expect(mocks.appendProjectRevision).not.toHaveBeenCalled();
  });
});

describe("typing a reply from the iPhone app", () => {
  const answered = run("succeeded", [{ key: "result", output: { guidance: reply } }]);
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.replyFeedback.mockResolvedValue(new Map());
    mocks.getProject.mockResolvedValue(project);
    mocks.listGenerations.mockResolvedValue([answered]);
    mocks.appendProjectRevision.mockResolvedValue({});
  });

  it("offers the open question's options and says it is the person's turn", async () => {
    const view = await brandConversation(auth, PROJECT);
    expect(view.choiceTurnId).toBe(turn.id);
    expect(view.open).toMatchObject({ turnId: turn.id, next: "reply" });
  });

  it("saves the typed text as a message turn that asks Embel to read it", async () => {
    await sendBrandMessage(auth, PROJECT, { text: "  Add Cora too  ", expectedRevision: 1 });
    const [, saved] = mocks.appendProjectRevision.mock.calls[0]!;
    expect(saved.context.intake.conversation.at(-1)).toMatchObject({ kind: "user_message", text: "Add Cora too" });
    expect(saved.context.intake.guidedInterview.turns.at(-1)).toMatchObject({
      stage: "competitors",
      purpose: "message",
      inputRevision: 2,
    });
    await expect(sendBrandMessage(auth, PROJECT, { text: "x", expectedRevision: 7 })).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("advances nothing when Embel's reply leaves the choice to the person, and refuses another turn", async () => {
    await advanceBrandTurn(auth, PROJECT, { turnId: turn.id, expectedRevision: 1 });
    expect(mocks.appendProjectRevision).not.toHaveBeenCalled();
    await expect(
      advanceBrandTurn(auth, PROJECT, { turnId: "44444444-4444-4444-8444-444444444444", expectedRevision: 1 }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("reopens the step Embel redirects to, with a new turn at the next revision", async () => {
    const message = sendContext("Look at audience instead");
    const messageTurn = message.intake.guidedInterview!.turns.at(-1)!;
    mocks.getProject.mockResolvedValue({ ...project, current_revision: 2, context: message });
    mocks.listGenerations.mockResolvedValue([
      {
        id: "run-2",
        kind: "strategy.reformulate",
        status: "succeeded",
        inputRevision: 2,
        outputs: [
          {
            key: "result",
            output: {
              guidance: {
                turnId: messageTurn.id,
                stage: "competitors",
                kind: "redirect",
                message: "Let me look again.",
                targetStage: "competitors",
              },
            },
          },
        ],
      },
    ]);
    expect((await brandConversation(auth, PROJECT)).open).toMatchObject({ next: "advance" });
    await advanceBrandTurn(auth, PROJECT, { turnId: messageTurn.id, expectedRevision: 2 });
    const [, saved] = mocks.appendProjectRevision.mock.calls[0]!;
    expect(saved.context.intake.guidedInterview.turns.at(-1)).toMatchObject({
      stage: "competitors",
      purpose: "research",
      inputRevision: 3,
    });
  });
});

describe("Embel's thoughts, ratings and Try again in the app", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.replyFeedback.mockResolvedValue(new Map());
    mocks.getProject.mockResolvedValue(project);
    mocks.replyFeedback.mockResolvedValue(new Map([[turn.id, "up"]]));
  });
  const finished = (status: string) => ({
    ...run(status, [
      { key: "thoughts.1", output: { version: 1, parts: [{ title: "Looking", text: "At rivals." }] } },
      ...(status === "succeeded" ? [{ key: "result", output: { guidance: reply } }] : []),
    ]),
    createdAt: "2026-12-07T00:00:00.000Z",
    finishedAt: "2026-12-07T00:00:09.000Z",
  });

  it("shows how Embel thought and the person's own rating", async () => {
    mocks.listGenerations.mockResolvedValue([finished("failed")]);
    const [, item] = (await brandConversation(auth, PROJECT)).items;
    expect(item).toMatchObject({
      status: "failed",
      thoughts: [{ title: "Looking", text: "At rivals." }],
      thoughtSeconds: 9,
      feedback: "up",
    });
  });
  it("asks the open turn again as a new turn, but not while Embel works or before it started", async () => {
    mocks.listGenerations.mockResolvedValue([finished("failed")]);
    mocks.getProject.mockResolvedValueOnce(project).mockResolvedValue({ ...project, current_revision: 2 });
    await retryBrandTurn(auth, PROJECT, { turnId: turn.id, expectedRevision: 1 });
    const [, saved] = mocks.appendProjectRevision.mock.calls[0]!;
    const turns = saved.context.intake.guidedInterview.turns;
    expect(turns.at(-1)).toMatchObject({ stage: "competitors", inputRevision: 2 });
    expect(turns.at(-1).id).not.toBe(turn.id);

    mocks.getProject.mockResolvedValue(project);
    mocks.listGenerations.mockResolvedValue([finished("running")]);
    await expect(retryBrandTurn(auth, PROJECT, { turnId: turn.id, expectedRevision: 1 })).rejects.toMatchObject({
      code: "conflict",
    });
    mocks.listGenerations.mockResolvedValue([]);
    await expect(retryBrandTurn(auth, PROJECT, { turnId: turn.id, expectedRevision: 1 })).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(retryBrandTurn(auth, PROJECT, { turnId: turn.id, expectedRevision: 3 })).rejects.toMatchObject({
      code: "conflict",
    });
  });
});
