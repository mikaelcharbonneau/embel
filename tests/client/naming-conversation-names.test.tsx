// @vitest-environment jsdom
import { sessionStandIn } from "./session-stand-in";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useReplyRegistry, WorkspaceReplyBox, WorkspaceReplyRegistry } from "@/components/workspace/workspace-reply";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { installNamePreviewDialog, namePreview } from "../fixtures/name-preview-dialog";
import { ProjectNamingWorkspace } from "@/components/naming/project-naming-workspace";
import { createNamingBrainMemory } from "@/components/naming/naming-brain-memory";
import { createAccountDraftMemory } from "@/components/workspace/account-draft-memory";
import { accountProjectSchema } from "@/domain/project-api";
import { projectNamingOverviewSchema, type ProjectNamingOverview } from "@/domain/naming-jobs";
import {
  getNamingReadiness,
  nameIdentityKey,
  namingStrategyBasis,
  namingStrategyKey,
  type ProjectNameEntry,
} from "@/domain/project-naming";
import { initialNamingPreferencesV2, NAMING_APPROACHES } from "@/domain/naming-brain-preferences";
import {
  NAMING_GENERATION_CAUTION,
  type NamingFeedEntry,
  type NamingGenerationFeed,
  type NamingRun,
} from "@/domain/naming-generation";
import { initialNamingView } from "@/components/naming/use-project-naming";
import { reviewedStrategy } from "../fixtures/reviewed-strategy";

/** Voice · Name inside the project conversation, end to end against a synthetic API. */
const mock = vi.hoisted(() => ({
  memory: null as ReturnType<typeof createNamingBrainMemory> | null,
  drafts: null as ReturnType<typeof createAccountDraftMemory> | null,
  current: vi.fn(),
  expire: vi.fn(),
}));
const id = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const account = { status: "ready" as const, userId: id(1), workspaceId: id(1), generation: 1 },
  projectId = id(2),
  runId = id(7),
  jobId = id(6),
  when = "2026-11-08T01:30:00Z";
vi.mock("@/components/workspace/account-session", () => ({
  useAccountSession: () =>
    sessionStandIn({
      session: account,
      namingBrainDrafts: mock.memory,
      drafts: mock.drafts,
      isCurrent: mock.current,
      expire: mock.expire,
    }),
  AccountStatus: () => null,
}));
const base = `/api/projects/${projectId}/naming`,
  owned = { ownerId: account.userId, projectId };
let host: HTMLDivElement,
  hosts: { messages: HTMLDivElement; results: HTMLDivElement; composer: HTMLDivElement },
  root: Root;
let state: ProjectNamingOverview,
  manual: ProjectNameEntry[],
  server: NamingGenerationFeed,
  failImport: boolean,
  /** The account's credit balance as /api/credits reports it, and how a start or a Stop is answered. */
  creditBalance: number,
  refuseStart: { status: number; code?: string } | null,
  refuseStop: boolean,
  /** Statuses that answer the next view saves, in order, before saves work again. */
  refuseView: number[],
  onNameConfirmed: Mock<() => void>;
const requests: { path: string; method: string; body: Record<string, unknown> | null; account: string | null }[] = [];
const buttons = () => [...(namePreview(host) ?? host).querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) =>
  buttons().find(
    (row) => row.textContent?.trim() === name || row.getAttribute("aria-label") === name || row.title === name,
  );
async function click(name: string) {
  expect(button(name), name).toBeDefined();
  await act(async () => button(name)!.click());
}
const posts = (suffix: string) => requests.filter((row) => row.method !== "GET" && row.path.endsWith(suffix));
const names = () => hosts.results.textContent ?? "";
const chat = () => hosts.messages.textContent ?? "";
async function render() {
  await act(async () =>
    root.render(
      <ProjectNamingWorkspace
        projectId={projectId}
        inline={{ ...hosts, onQuestion: vi.fn(), onCanvas: vi.fn(), onNameConfirmed }}
      />,
    ),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}
async function type(element: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function manualEntry(value: string, n: number): ProjectNameEntry {
  const candidateId = id(n);
  return {
    candidate: {
      ...owned,
      id: candidateId,
      value,
      identityKey: nameIdentityKey(value),
      rationale: "Synthetic own name",
      contextRevision: 1,
      strategyBasis: namingStrategyBasis(state.project.context),
      strategyKey: namingStrategyKey(state.project.context),
      createdAt: when,
      origin: {
        kind: "local_import",
        ...owned,
        candidateId,
        contextRevision: 1,
        source: { id: candidateId, value, createdAt: when, origin: "manual", history: [] },
        capturedContext: state.project.context,
      },
    },
    retention: { ...owned, candidateId, revision: 0, favorite: false, saved: false, updatedAt: null },
  };
}
function generated(n: number): NamingFeedEntry {
  const candidateId = id(100 + n),
    value = `Synthetic ${n}`,
    createdAt = new Date(Date.parse(when) + n * 1000).toISOString();
  return {
    runId,
    primaryApproach: "real_words",
    entry: {
      candidate: {
        ...owned,
        id: candidateId,
        value,
        identityKey: nameIdentityKey(value),
        rationale: "A synthetic proposal.",
        caution: NAMING_GENERATION_CAUTION,
        contextRevision: 1,
        strategyBasis: namingStrategyBasis(state.project.context),
        strategyKey: namingStrategyKey(state.project.context),
        createdAt,
        origin: {
          kind: "brainstorm",
          version: 1,
          profile: "brainstorm_v1",
          ...owned,
          candidateId,
          contextRevision: 1,
          value,
          batchId: runId,
          jobId,
          runId,
          callId: id(8),
          responseId: "resp_synthetic",
          requestId: null,
          model: "synthetic",
          generatedAt: createdAt,
        },
      },
      retention: { ...owned, candidateId, revision: 0, favorite: false, saved: false, updatedAt: null },
    },
  };
}
const run = (patch: Partial<NamingRun>): NamingRun => ({
  runId,
  jobId,
  kind: "initial",
  state: "running",
  target: 100,
  savedCount: 0,
  errorCode: null,
  usage: null,
  createdAt: when,
  finishedAt: null,
  ...patch,
});

beforeEach(() => {
  installNamePreviewDialog();
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  Element.prototype.scrollIntoView = vi.fn();
  mock.memory = createNamingBrainMemory({ storage: () => null, debounceMs: 10 });
  mock.memory.bind(account);
  mock.drafts = createAccountDraftMemory();
  mock.current
    .mockReset()
    .mockImplementation((value) => value.userId === account.userId && value.generation === account.generation);
  mock.expire.mockReset();
  requests.length = 0;
  manual = [];
  failImport = false;
  creditBalance = 30;
  refuseStart = null;
  refuseStop = false;
  refuseView = [];
  onNameConfirmed = vi.fn();
  const project = accountProjectSchema.parse({
    id: projectId,
    owner_id: account.userId,
    title: "Synthetic kitchen",
    scope: "complete_brand",
    current_revision: 1,
    created_at: when,
    context: reviewedStrategy({ description: "A synthetic kitchen brief" }),
  });
  const preferences = {
    ...initialNamingPreferencesV2(project.context),
    approaches: ["real_words" as const],
    directness: "all" as const,
  };
  // Every question already confirmed: the conversation is at "Your naming direction".
  const namingChat = {
    version: 1 as const,
    preferencesVersion: 2,
    confirmed: {
      approaches: JSON.stringify(["real_words"]),
      directness: JSON.stringify("all"),
      length: JSON.stringify([null, null]),
      fragments: JSON.stringify([[], []]),
    },
  };
  state = projectNamingOverviewSchema.parse({
    project,
    readiness: getNamingReadiness(project.context, project.scope),
    session: {
      ...owned,
      revision: 1,
      currentPreferencesVersion: 2,
      latestBatchSequence: 0,
      currentSelectionId: null,
      viewRevision: 1,
      viewState: { ...initialNamingView, namingChat },
      createdAt: when,
      updatedAt: when,
    },
    preferences: { ...owned, version: 2, preferences, createdAt: when },
    currentSelection: null,
    candidates: { ...owned, items: [], nextCursor: null },
    batches: { ...owned, items: [], nextCursor: null },
    jobs: [],
    availability: { status: "unavailable", operation: "naming.generate", reason: "worker_unavailable" },
    screening: {
      domains: { status: "not_checked", reason: "integration_unavailable" },
      handles: { status: "not_checked", reason: "integration_unavailable" },
      trademarks: { status: "not_checked", reason: "integration_unavailable" },
    },
  });
  server = { version: 2, projectId, availability: { status: "available" }, run: null, entries: [], nextCursor: null };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, options: RequestInit) => {
      if (path === "/api/standalone-checks")
        return Response.json({ ownerId: account.userId, domains: "unavailable", youtube: false, euipo: false });
      if (path === "/api/credits")
        return Response.json({
          credits: { planId: "free", balance: creditBalance, periodEnd: "2026-12-01T00:00:00Z" },
        });
      const url = new URL(path, "https://fixture.invalid"),
        method = options.method ?? "GET",
        body = options.body ? JSON.parse(String(options.body)) : null;
      requests.push({ path: url.pathname, method, body, account: new Headers(options.headers).get("X-Embel-Account") });
      if (url.pathname === base) return Response.json(state);
      if (url.pathname === `${base}/custom`) return Response.json({ ...owned, items: manual, nextCursor: null });
      if (url.pathname === `${base}/feed`) {
        const after = url.searchParams.get("cursorId"),
          start = after ? server.entries.findIndex((row) => row.entry.candidate.id === after) + 1 : 0;
        return Response.json({ feed: { ...server, entries: server.entries.slice(start) } });
      }
      if (url.pathname === `${base}/feed/ensure` || url.pathname === `${base}/steering`) {
        if (refuseStart)
          return Response.json(
            { error: { code: refuseStart.code ?? "internal_error", message: "Synthetic refusal." } },
            { status: refuseStart.status },
          );
        server = { ...server, run: run({ kind: body.kind, state: "queued", runId: id(900 + requests.length) }) };
        return Response.json({ feed: server, run: server.run, reused: false });
      }
      if (url.pathname === `${base}/feed/stop`) {
        if (refuseStop) return Response.json({ error: { code: "internal_error" } }, { status: 500 });
        server = { ...server, run: server.run && { ...server.run, state: "cancel_requested" } };
        return Response.json({ feed: server });
      }
      if (url.pathname === `${base}/imports`) {
        const fresh = manualEntry(body.source.value, 999),
          created = {
            ...fresh,
            candidate: { ...fresh.candidate, origin: { ...fresh.candidate.origin, source: body.source } },
          } as ProjectNameEntry;
        const entry =
          manual.find(
            (row) => row.candidate.origin.kind === "local_import" && row.candidate.origin.source.id === body.source.id,
          ) ?? created;
        if (!manual.includes(entry)) manual.push(entry);
        if (failImport) {
          failImport = false;
          return Response.json({}, { status: 503 });
        }
        return Response.json({ entry });
      }
      if (url.pathname === `${base}/preferences`) {
        const version = body.expectedPreferencesVersion + 1;
        state = {
          ...state,
          preferences: { ...owned, version, preferences: body.preferences, createdAt: when },
          session: { ...state.session!, currentPreferencesVersion: version },
        };
        return Response.json({ session: state.session, preferences: state.preferences });
      }
      if (url.pathname === `${base}/view`) {
        const refusal = refuseView.shift();
        if (refusal) return Response.json({ error: { code: "conflict" } }, { status: refusal });
        state = {
          ...state,
          session: { ...state.session!, viewRevision: body.expectedViewRevision + 1, viewState: body.viewState },
        };
        return Response.json({ session: state.session });
      }
      if (url.pathname === `${base}/selection`) {
        const candidate = [
            ...manual.map((row) => row.candidate),
            ...server.entries.map((row) => row.entry.candidate),
          ].find((row) => row.id === body.candidateId)!,
          revision = body.expectedRevision + 1;
        const project = {
          ...state.project,
          current_revision: revision,
          context: { ...state.project.context, selectedName: candidate.value },
        };
        const selection = {
          id: id(5000),
          ...owned,
          candidateId: candidate.id,
          projectRevision: revision,
          previousSelectionId: null,
          acceptedEarlierContext: false,
          createdAt: when,
        };
        state = {
          ...state,
          project,
          currentSelection: { selection, candidate },
          session: { ...state.session!, currentSelectionId: selection.id },
        };
        return Response.json({ project, currentSelection: state.currentSelection, session: state.session });
      }
      throw Error(`Unexpected synthetic request ${method} ${url.pathname}`);
    }),
  );
  host = document.createElement("div");
  document.body.append(host);
  hosts = {
    messages: document.createElement("div"),
    results: document.createElement("div"),
    composer: document.createElement("div"),
  };
  const app = document.createElement("div");
  host.append(hosts.messages, hosts.results, hosts.composer, app);
  root = createRoot(app);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  mock.memory?.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("adds and chooses your own name before any names are generated, without starting generation", async () => {
  await render();
  const form = hosts.messages.querySelector<HTMLFormElement>('form[aria-label="Add your own name"]')!;
  expect(form).not.toBeNull();
  expect(names()).toBe("");
  await type(form.querySelector("input")!, "My kitchen name");
  await click("Add name");
  expect(manual).toHaveLength(1);
  expect(names()).toContain("My kitchen name");
  // Nothing is chosen yet: Send has nothing to continue with.
  expect(button("Continue to Slogan")).toBeUndefined();
  await act(async () => hosts.results.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
  // The reply box carries the chosen name; Send with nothing typed moves on with it.
  expect(hosts.composer.textContent).toContain("Name: My kitchen name");
  expect(state.currentSelection).toBeNull();
  await click("Continue to Slogan");
  expect(state.currentSelection?.candidate.value).toBe("My kitchen name");
  expect(posts("/ensure")).toHaveLength(0);
  expect(requests.filter((row) => row.method !== "GET").every((row) => row.account === account.userId)).toBe(true);
});

it("retries the exact unconfirmed import", async () => {
  await render();
  await type(
    hosts.messages.querySelector<HTMLInputElement>('form[aria-label="Add your own name"] input')!,
    "Lost acknowledgement",
  );
  failImport = true;
  await click("Add name");
  expect(button("Retry saving name")).toBeDefined();
  await click("Retry saving name");
  const imports = posts("/imports");
  expect(imports).toHaveLength(2);
  expect(imports[1]!.body).toEqual(imports[0]!.body);
  expect(manual).toHaveLength(1);
});

it("shows progress with Stop while names arrive, then Stopped and More names", async () => {
  server = { ...server, run: run({ savedCount: 2 }), entries: [generated(1), generated(2)] };
  await render();
  expect(names()).toContain("Synthetic 1");
  expect(chat()).toContain("Generating names… 2 of 100");
  expect(button("Suggest more names")!.disabled).toBe(true);
  server = { ...server, run: run({ savedCount: 3 }), entries: [...server.entries, generated(3)] };
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(names()).toContain("Synthetic 3");
  expect(chat()).toContain("Generating names… 3 of 100");
  await click("Stop");
  expect(posts("/feed/stop")).toEqual([expect.objectContaining({ body: {}, account: account.userId })]);
  expect(chat()).toContain("Stopping… 3 names saved.");
  server = { ...server, run: run({ state: "cancelled", savedCount: 3, finishedAt: when }) };
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(chat()).toContain("Stopped. 3 names saved.");
  expect(button("Suggest more names")!.disabled).toBe(false);
  await click("Suggest more names");
  expect(posts("/feed/ensure").map((row) => row.body)).toMatchObject([
    {
      version: 2,
      kind: "more",
      expectedProjectRevision: 1,
      expectedPreferencesVersion: 2,
      seedIds: [],
      instruction: null,
    },
  ]);
  expect(chat()).toContain("Generating names… 0 of 100");
});

it("shows fewer than 100 finished names without a warning", async () => {
  server = {
    ...server,
    run: run({ state: "succeeded", savedCount: 3, finishedAt: when }),
    entries: [generated(1), generated(2), generated(3)],
  };
  await render();
  expect(names()).toContain("Synthetic 3");
  expect(names()).not.toMatch(/fewer|couldn’t|ended before|shortfall|incomplete/i);
  expect(hosts.results.querySelector('[role="alert"]')).toBeNull();
  expect(hosts.messages.querySelector('[role="alert"]')).toBeNull();
  expect(button("Suggest more names")!.disabled).toBe(false);
});

it("explains a failed run and Try again starts the same kind with a new request", async () => {
  server = { ...server, run: run({ state: "failed", errorCode: "send_interrupted", finishedAt: when }) };
  await render();
  expect(chat()).toContain("No names yet.");
  expect(chat()).toContain("Name generation was interrupted before it started. Try again.");
  await click("Try again");
  expect(posts("/feed/ensure").map((row) => row.body)).toMatchObject([{ kind: "initial" }]);
});

describe("the same answer as Logo and Creative direction (docs/state-machines.md)", () => {
  const finished = () => ({
    ...server,
    run: run({ state: "succeeded", savedCount: 2, finishedAt: when }),
    entries: [generated(1), generated(2)],
  });
  const noCredits = "You have no credits left this month. New credits arrive on December 1.";
  it("turns Suggest more names off at 0 credits, with the note the other steps show", async () => {
    creditBalance = 0;
    server = finished();
    await render();
    expect(button("Suggest more names")!.disabled).toBe(true);
    expect(chat()).toContain(noCredits);
    expect(hosts.messages.querySelector('a[href="/plans"]')?.textContent).toBe("See plans");
    expect(chat() + names()).not.toMatch(/\$/);
    expect(posts("/feed/ensure")).toHaveLength(0);
  });
  it("keeps Suggest more names on while the balance covers something or is not known", async () => {
    server = finished();
    await render();
    expect(button("Suggest more names")!.disabled).toBe(false);
    expect(chat()).not.toContain("You have no credits left");
  });
  it("after a start refused for credits, reads the balance again and turns the start off", async () => {
    server = finished();
    await render();
    creditBalance = 0;
    refuseStart = { status: 402, code: "insufficient_credits" };
    await click("Suggest more names");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(chat()).toContain("You’ve used this month’s credits. They renew on December 1. Your names are saved.");
    expect(button("Suggest more names")!.disabled).toBe(true);
    expect(button("Try again")).toBeUndefined();
    // One message about credits, not two.
    expect(chat()).not.toContain("You have no credits left");
  });
  it("keeps the start off after today's limit, with no Try again and no countdown", async () => {
    server = finished();
    await render();
    refuseStart = { status: 429, code: "daily_limit" };
    await click("Suggest more names");
    expect(chat()).toContain(
      "You’ve reached today’s limit for name generation. Try again tomorrow. Your names are saved.",
    );
    expect(button("Suggest more names")!.disabled).toBe(true);
    expect(button("Try again")).toBeUndefined();
    // Later reads that show nothing new change nothing.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(button("Suggest more names")!.disabled).toBe(true);
    expect(posts("/feed/ensure")).toHaveLength(1);
    // A read that shows a run (started elsewhere before the limit) says otherwise.
    server = { ...server, run: run({ kind: "more", runId: id(950), savedCount: 0 }) };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(chat()).toContain("Generating names… 0 of 100");
    server = { ...server, run: run({ kind: "more", runId: id(950), state: "succeeded", finishedAt: when }) };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(button("Suggest more names")!.disabled).toBe(false);
  });
  it("says generation is unavailable when the step is switched off, and lets the person ask again later", async () => {
    server = finished();
    await render();
    refuseStart = { status: 503, code: "generation_unavailable" };
    await click("Suggest more names");
    expect(chat()).toContain("AI name generation is unavailable right now.");
    expect(chat()).not.toContain("couldn’t be confirmed");
    expect(button("Try again")).toBeUndefined();
    expect(button("Suggest more names")!.disabled).toBe(false);
    refuseStart = null;
    await click("Suggest more names");
    expect(chat()).toContain("Generating names… 0 of 100");
    // Nothing was admitted the first time, so the second click is a new request.
    const keys = posts("/feed/ensure").map((row) => row.body!.idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });
  it.each([{ status: 503, code: "start_unconfirmed" }, { status: 503 }])(
    "keeps an admitted start that may not have begun as unconfirmed: only Try again, same key (%o)",
    async (refusal) => {
      server = finished();
      await render();
      refuseStart = refusal;
      await click("Suggest more names");
      expect(chat()).toContain("Name generation couldn’t be confirmed. Try again.");
      expect(button("Suggest more names")!.disabled).toBe(true);
      refuseStart = null;
      await click("Try again");
      const keys = posts("/feed/ensure").map((row) => row.body!.idempotencyKey);
      expect(keys).toHaveLength(2);
      expect(new Set(keys).size).toBe(1);
    },
  );
  it("keeps progress and Stop when Stop couldn't be confirmed while names are written", async () => {
    server = { ...server, run: run({ savedCount: 2 }), entries: [generated(1), generated(2)] };
    await render();
    refuseStop = true;
    await click("Stop");
    expect(chat()).toContain("Generating names… 2 of 100");
    expect(chat()).toContain("Stop couldn’t be confirmed.");
    expect(button("Stop")!.disabled).toBe(false);
    refuseStop = false;
    await click("Try again");
    expect(posts("/feed/stop")).toHaveLength(2);
    expect(chat()).toContain("Stopping… 2 names saved.");
    expect(chat()).not.toContain("Stop couldn’t be confirmed.");
  });
});

it("says plainly when AI name generation is unavailable", async () => {
  server = {
    ...server,
    availability: { status: "unavailable", code: "worker_unavailable" },
    entries: [generated(1)],
    run: run({ state: "succeeded", savedCount: 1, finishedAt: when }),
  };
  await render();
  expect(chat()).toContain("AI name generation is unavailable right now.");
  expect(button("Suggest more names")!.disabled).toBe(true);
});

it("keeps the name checks in the details overlay, offers More like this and no Explore variations", async () => {
  server = { ...server, run: run({ state: "succeeded", savedCount: 1, finishedAt: when }), entries: [generated(1)] };
  await render();
  await click("Details for Synthetic 1");
  expect(namePreview(host)?.querySelector("h2")?.textContent).toBe("Synthetic 1");
  expect(button("Explore variations")).toBeUndefined();
  expect(button("Save name")).toBeDefined();
  const seed = namePreview(host)!.querySelector<HTMLInputElement>('footer input[type="checkbox"]')!;
  expect(seed.closest("label")?.textContent).toBe("More like this: Synthetic 1");
  await act(async () => seed.click());
  expect(mock.memory!.get(account, projectId)!.steeringDraft.candidateIds).toEqual([id(101)]);
  await click("Close name details");
  await type(hosts.composer.querySelector("textarea")!, "Softer vowels");
  await act(async () => {
    button("Send naming direction")!.click();
  });
  expect(posts("/steering").map((row) => row.body)).toMatchObject([
    { version: 2, kind: "steer", seedIds: [id(101)], instruction: "Softer vowels" },
  ]);
  expect(mock.memory!.get(account, projectId)!.steeringDraft).toEqual({ candidateIds: [], instruction: "" });
});

it("steers with typed guidance alone once names exist", async () => {
  server = { ...server, run: run({ state: "succeeded", savedCount: 1, finishedAt: when }), entries: [generated(1)] };
  await render();
  await type(hosts.composer.querySelector("textarea")!, "Shorter and warmer");
  await act(async () => {
    button("Send naming direction")!.click();
  });
  expect(posts("/steering").map((row) => row.body)).toMatchObject([
    { kind: "steer", seedIds: [], instruction: "Shorter and warmer" },
  ]);
  expect(requests.some((row) => row.path.endsWith("/preferences"))).toBe(false);
});

it("returns an older saved filter or workshop view to the single names list", async () => {
  state = {
    ...state,
    session: {
      ...state.session!,
      viewState: {
        ...state.session!.viewState,
        pane: "workshop",
        filter: "saved",
        query: "Juniper",
        workshopCandidateId: id(101),
      },
    },
  };
  server = { ...server, run: run({ state: "succeeded", savedCount: 1, finishedAt: when }), entries: [generated(1)] };
  await render();
  expect(posts("/view").map((row) => row.body?.viewState)).toMatchObject([
    { pane: "results", filter: "all", query: "", visibleBatchId: null, workshopCandidateId: null },
  ]);
  expect(names()).toContain("Synthetic 1");
});

it("returns the older view once: a refused return is sent again only when a newer saved view arrives", async () => {
  const older = { ...state.session!.viewState, pane: "workshop" as const, filter: "saved" as const };
  state = { ...state, session: { ...state.session!, viewState: older } };
  server = { ...server, run: run({ state: "succeeded", savedCount: 1, finishedAt: when }), entries: [generated(1)] };
  // The view was saved elsewhere meanwhile: the return is refused, and the newer view still needs it.
  refuseView = [409];
  await render();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  // Refused, and not sent again in a loop while the saved view is the same one.
  expect(posts("/view")).toHaveLength(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(posts("/view")).toHaveLength(1);
  state = { ...state, session: { ...state.session!, viewRevision: 2, viewState: { ...older, query: "Juniper" } } };
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_000);
  });
  expect(posts("/view").map((row) => row.body)).toMatchObject([
    { expectedViewRevision: 1 },
    { expectedViewRevision: 2, viewState: { pane: "results", filter: "all", query: "" } },
  ]);
  expect(state.session!.viewState).toMatchObject({ pane: "results", filter: "all", query: "" });
  // Saved: never sent again.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(posts("/view")).toHaveLength(2);
});

it("starts the first names when the last choices answer is confirmed", async () => {
  const viewState = state.session!.viewState,
    confirmed = viewState.namingChat!.confirmed;
  state = {
    ...state,
    session: {
      ...state.session!,
      viewState: {
        ...viewState,
        namingChat: {
          ...viewState.namingChat!,
          confirmed: { approaches: confirmed.approaches, directness: confirmed.directness },
        },
      },
    },
  };
  await render();
  expect(hosts.messages.querySelector("#project-naming-preferences-heading")?.textContent).toBe(
    "Any length limits or text to include or avoid?",
  );
  expect(posts("/ensure")).toHaveLength(0);
  await act(async () => {
    buttons()
      .find((row) => row.textContent === "Continue" && hosts.messages.contains(row))!
      .click();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(posts("/view").at(-1)?.body?.viewState).toMatchObject({
    namingChat: { confirmed: { length: JSON.stringify([null, null]) } },
  });
  expect(posts("/feed/ensure").map((row) => row.body)).toMatchObject([
    {
      version: 2,
      kind: "initial",
      expectedProjectRevision: 1,
      expectedPreferencesVersion: 2,
      seedIds: [],
      instruction: null,
    },
  ]);
  expect(chat()).toContain("Generating names… 0 of 100");
});

it("starts the first generated set from More names when only your own names exist", async () => {
  manual = [manualEntry("My own idea", 999)];
  await render();
  expect(names()).toContain("My own idea");
  await click("Suggest more names");
  expect(posts("/feed/ensure").map((row) => row.body)).toMatchObject([{ kind: "initial" }]);
});

describe("domain checks on the Naming results", () => {
  const checks = () => (fetch as unknown as Mock).mock.calls.filter(([path]) => path === "/api/standalone-checks");
  const domainLookups = () =>
    checks()
      .filter(([, options]) => options?.method === "POST")
      .map(([, options]) => JSON.parse(String(options.body)));
  beforeEach(() => {
    // Connected lookups, so a check that started on its own would reach the server.
    const fallback = (fetch as unknown as Mock).getMockImplementation() as (
      path: string,
      options: RequestInit,
    ) => Promise<Response>;
    (fetch as unknown as Mock).mockImplementation(async (path: string, options: RequestInit = {}) => {
      if (path !== "/api/standalone-checks") return fallback(path, options);
      if (!options.method || options.method === "GET")
        return Response.json({ ownerId: account.userId, domains: "rdap", youtube: true, euipo: true });
      const { domain } = JSON.parse(String(options.body));
      return Response.json({
        ownerId: account.userId,
        result: {
          status: "domain",
          quote: null,
          check: {
            id: "domain-fixture",
            provider: "Public registry RDAP",
            domain,
            availability: "taken",
            checkedAt: "2026-11-08T15:00:00Z",
            validUntil: new Date(Date.now() + 3_600_000).toISOString(),
            evidenceReference: "rdap:fixture",
            sourceUrl: `https://rdap.example.test/domain/${domain}`,
          },
        },
      });
    });
    server = {
      ...server,
      run: run({ state: "succeeded", savedCount: 100, finishedAt: when }),
      entries: Array.from({ length: 100 }, (_, index) => generated(index + 1)),
    };
  });

  it("shows the names without domain status and checks no domain on its own", async () => {
    await render();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(button("Details for Synthetic 1")).toBeDefined();
    expect(names()).toContain("Synthetic 40");
    expect(names()).toContain("Show 40 more names");
    expect(checks()).toHaveLength(0);
    expect(names()).not.toMatch(/\.com|domain/i);
  });

  it("checks a name's domain once, only when Check domain is clicked in its details, and shows that result on reopening", async () => {
    await render();
    await click("Details for Synthetic 7");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    const preview = namePreview(host)!;
    expect(preview.querySelector<HTMLInputElement>("input")?.value).toBe("synthetic7");
    // Opening the details only reads which lookups are connected.
    expect(checks().map(([, options]) => options?.method ?? "GET")).toEqual(["GET"]);
    expect(domainLookups()).toHaveLength(0);
    await click("Check synthetic7.com");
    expect(domainLookups()).toEqual([{ tool: "domains", domain: "synthetic7.com" }]);
    expect(preview.querySelector("[data-status]")?.textContent).toBe("Taken");
    expect(preview.textContent).toContain("Checked with the public registry");
    expect(preview.querySelector("time")?.getAttribute("dateTime")).toBe("2026-11-08T15:00:00Z");
    await click("Close name details");
    expect(names()).not.toMatch(/\.com|domain/i);
    // Reopening shows the earlier result with when it was checked, without a new lookup.
    await click("Details for Synthetic 7");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(namePreview(host)!.querySelector("[data-status]")?.textContent).toBe("Taken");
    expect(namePreview(host)!.querySelector("time")?.getAttribute("dateTime")).toBe("2026-11-08T15:00:00Z");
    await click("Close name details");
    // Another name has no result until its own check.
    await click("Details for Synthetic 8");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(namePreview(host)!.querySelector("[data-status]")?.textContent).toBe("Not checked");
    expect(domainLookups()).toHaveLength(1);
  });
});

describe("in the Workspace's reply box", () => {
  let overlay: HTMLDivElement;
  function Harness() {
    const registry = useReplyRegistry();
    const [value, setValue] = useState("");
    return (
      <WorkspaceReplyRegistry.Provider value={registry.register}>
        <ProjectNamingWorkspace
          projectId={projectId}
          inline={{ ...hosts, reply: "workspace", overlay, onQuestion: vi.fn(), onCanvas: vi.fn(), onNameConfirmed }}
        />
        <WorkspaceReplyBox
          value={value}
          onChange={setValue}
          action={registry.action}
          textDisabled={!registry.action?.onSendText}
        />
      </WorkspaceReplyRegistry.Provider>
    );
  }
  async function renderInWorkspace() {
    overlay = document.createElement("div");
    host.append(overlay);
    await act(async () => root.render(<Harness />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
  const reply = () => host.querySelector<HTMLFormElement>('form[aria-label="Reply"]')!;
  const chips = () => [...reply().querySelectorAll(".e-chip")].map((chip) => chip.textContent);

  it("keeps the reply box's Stop and the progress when Stop couldn't be confirmed", async () => {
    server = { ...server, run: run({ savedCount: 2 }), entries: [generated(1), generated(2)] };
    await renderInWorkspace();
    const stop = () => reply().querySelector<HTMLButtonElement>('button[aria-label="Stop writing names"]');
    refuseStop = true;
    await act(async () => stop()!.click());
    expect(chat()).toContain("Generating names… 2 of 100");
    expect(chat()).toContain("Stop couldn’t be confirmed.");
    expect(stop()).not.toBeNull();
    expect(stop()!.disabled).toBe(false);
    refuseStop = false;
    await act(async () =>
      [...hosts.messages.querySelectorAll("button")].find((item) => item.textContent === "Try again")!.click(),
    );
    expect(posts("/feed/stop")).toHaveLength(2);
    expect(chat()).toContain("Stopping… 2 names saved.");
  });
  it("puts Stop in the reply box while names are written, and Send moves on once a name is marked", async () => {
    server = { ...server, run: run({ savedCount: 2 }), entries: [generated(1), generated(2)] };
    await renderInWorkspace();
    // No naming composer of its own: the reply box carries the step.
    expect(hosts.composer.childElementCount).toBe(0);
    expect(hosts.messages.querySelector("textarea")).toBeNull();
    expect(chat()).toContain("Generating names… 2 of 100");
    expect([...hosts.messages.querySelectorAll("button")].map((item) => item.textContent)).not.toContain("Stop");
    expect(reply().querySelector('button[type="submit"]')).toBeNull();
    await act(async () => reply().querySelector<HTMLButtonElement>('button[aria-label="Stop writing names"]')!.click());
    expect(posts("/feed/stop")).toEqual([expect.objectContaining({ body: {}, account: account.userId })]);
    server = { ...server, run: run({ state: "succeeded", savedCount: 2, finishedAt: when }) };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await act(async () => hosts.results.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
    expect(chips()).toEqual(["Name: Synthetic 1"]);
    const send = reply().querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(send.getAttribute("aria-label")).toBe("Continue to Slogan");
    await act(async () => send.click());
    expect(state.currentSelection?.candidate.value).toBe("Synthetic 1");
  });

  it("steers the next names with typed text, then clears the reply box", async () => {
    server = { ...server, run: run({ state: "succeeded", savedCount: 1, finishedAt: when }), entries: [generated(1)] };
    await renderInWorkspace();
    const textarea = reply().querySelector("textarea")!;
    await type(textarea, "Shorter and warmer");
    await act(async () => reply().querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(posts("/steering").map((row) => row.body)).toMatchObject([
      { kind: "steer", seedIds: [], instruction: "Shorter and warmer" },
    ]);
    expect(textarea.value).toBe("");
  });

  it("opens name details in the work-area overlay, not as a modal", async () => {
    server = { ...server, run: run({ state: "succeeded", savedCount: 1, finishedAt: when }), entries: [generated(1)] };
    await renderInWorkspace();
    await click("Details for Synthetic 1");
    expect(overlay.querySelector(".e-workspace__overlay dialog[open] h2")?.textContent).toBe("Synthetic 1");
  });
});

describe("with the naming questions on the reply box", () => {
  let question: HTMLDivElement;
  const reported = vi.fn();
  function Harness() {
    const registry = useReplyRegistry();
    const [value, setValue] = useState("");
    return (
      <WorkspaceReplyRegistry.Provider value={registry.register}>
        <ProjectNamingWorkspace
          projectId={projectId}
          inline={{
            ...hosts,
            question,
            reply: "workspace",
            onQuestion: vi.fn(),
            onCanvas: vi.fn(),
            onNameConfirmed,
            onNameChoice: reported,
          }}
        />
        <WorkspaceReplyBox
          value={value}
          onChange={setValue}
          action={registry.action}
          textDisabled={!registry.action?.onSendText}
        />
      </WorkspaceReplyRegistry.Provider>
    );
  }
  /** Nothing answered yet: the conversation opens on the first naming question. */
  function unanswered() {
    const viewState = state.session!.viewState;
    state = {
      ...state,
      preferences: { ...state.preferences!, preferences: initialNamingPreferencesV2(state.project.context) },
      session: {
        ...state.session!,
        viewState: { ...viewState, namingChat: { ...viewState.namingChat!, confirmed: {} } },
      },
    };
  }
  async function settle() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
  }
  async function renderAttached() {
    question = document.createElement("div");
    host.append(question);
    reported.mockReset();
    await act(async () => root.render(<Harness />));
    await settle();
  }
  const reply = () => host.querySelector<HTMLFormElement>('form[aria-label="Reply"]')!;
  const send = () => reply().querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const heading = () => hosts.messages.querySelector("#project-naming-preferences-heading")?.textContent;
  const option = (label: string) =>
    [...question.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.startsWith(label))!;

  it("asks in the conversation, puts the choices on the reply box and answers with Send", async () => {
    unanswered();
    await renderAttached();
    expect(heading()).toBe("Which approaches would you like to explore?");
    // The conversation keeps the question as a plain message: no choices and no Continue of its own.
    expect(hosts.messages.querySelector('[aria-label="Naming approaches"]')).toBeNull();
    expect([...hosts.messages.querySelectorAll("button")].map((item) => item.textContent)).not.toContain("Continue");
    expect(question.querySelector(".reply-question__title")?.textContent).toBe("Naming approaches");
    expect(question.querySelector(".reply-question__hint")?.textContent).toBe("Choose any that apply");
    expect(question.querySelector(".reply-question__meta")?.textContent).toBe(
      `0 of ${NAMING_APPROACHES.length} selected`,
    );
    const group = question.querySelector('.reply-question__body [role="group"][aria-label="Naming approaches"]');
    expect(group?.querySelectorAll("button[aria-pressed]")).toHaveLength(NAMING_APPROACHES.length);
    // Send is Continue, and needs an approach, as the old Continue did.
    expect(send().getAttribute("aria-label")).toBe("Continue");
    expect(send().disabled).toBe(true);
    await act(async () => option("Real words").click());
    await act(async () => option("Phrases").click());
    expect(question.querySelector(".reply-question__meta")?.textContent).toBe(
      `2 of ${NAMING_APPROACHES.length} selected`,
    );
    expect(send().disabled).toBe(false);
    await act(async () => send().click());
    await settle();
    expect(posts("/preferences").at(-1)?.body?.preferences).toMatchObject({ approaches: ["real_words", "phrases"] });
    expect(posts("/view").at(-1)?.body?.viewState).toMatchObject({
      namingChat: { confirmed: { approaches: JSON.stringify(["phrases", "real_words"]) } },
    });

    // One click answers the single-choice question, once, and focus moves to the next question's choices.
    expect(heading()).toBe("How closely should names connect to the business?");
    const directness = question.querySelector('[role="radiogroup"][aria-label="Name directness"]')!;
    expect(directness).not.toBeNull();
    expect(document.activeElement).toBe(directness.querySelector('[role="radio"]'));
    expect(question.querySelector(".reply-question__hint")?.textContent).toBe("Choose one to continue");
    const views = posts("/view").length;
    const direct = option("Direct");
    await act(async () => {
      direct.click();
      direct.click();
    });
    await settle();
    expect(posts("/view")).toHaveLength(views + 1);
    expect(posts("/preferences").at(-1)?.body?.preferences).toMatchObject({ directness: "direct" });
    expect(posts("/view").at(-1)?.body?.viewState).toMatchObject({
      namingChat: { confirmed: { directness: JSON.stringify("direct") } },
    });

    // The last question's Continue starts the first names.
    expect(heading()).toBe("Any length limits or text to include or avoid?");
    expect(question.querySelector(".reply-question__title")?.textContent).toBe("Length and text");
    expect(question.querySelector(".reply-question__body textarea")).not.toBeNull();
    expect(posts("/feed/ensure")).toHaveLength(0);
    expect(send().getAttribute("aria-label")).toBe("Continue");
    await act(async () => send().click());
    await settle();
    expect(posts("/feed/ensure").map((row) => row.body)).toMatchObject([{ kind: "initial", seedIds: [] }]);
    // No question is open now: the reply box carries the names (Stop while they are written).
    expect(question.childElementCount).toBe(0);
    expect(reply().querySelector('button[aria-label="Stop writing names"]')).not.toBeNull();
  });

  it("keeps Stop for names being written in the conversation while a question holds Send", async () => {
    unanswered();
    server = { ...server, run: run({ savedCount: 1 }), entries: [generated(1)] };
    await renderAttached();
    expect(heading()).toBe("Which approaches would you like to explore?");
    expect(send().getAttribute("aria-label")).toBe("Continue");
    expect(reply().querySelector('button[aria-label="Stop writing names"]')).toBeNull();
    const stop = [...hosts.messages.querySelectorAll<HTMLButtonElement>("button")].find(
      (item) => item.textContent === "Stop",
    );
    expect(stop).toBeDefined();
    await act(async () => stop!.click());
    expect(posts("/feed/stop")).toHaveLength(1);
  });

  it("opens a name's details as a modal dialog with the name in its tile's style, and reports that style", async () => {
    server = {
      ...server,
      run: run({ state: "succeeded", savedCount: 3, finishedAt: when }),
      entries: [generated(1), generated(2), generated(3)],
    };
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    try {
      await renderAttached();
      // Every naming question is answered: nothing waits on the reply box.
      expect(question.childElementCount).toBe(0);
      const tile = hosts.results.querySelector<HTMLElement>(`#project-name-${id(101)}`)!;
      const style = tile.dataset.nameStyle;
      expect(style).toBeTruthy();
      await click("Details for Synthetic 1");
      const dialog = namePreview(host)!;
      expect(showModal).toHaveBeenCalledOnce();
      expect(dialog.closest(".e-workspace__overlay")).toBeNull();
      expect(dialog.querySelector<HTMLElement>("[data-name-style]")?.dataset.nameStyle).toBe(style);
      await click("Close name details");
      await act(async () => tile.querySelector<HTMLInputElement>('input[type="radio"]')!.click());
      expect(reported).toHaveBeenLastCalledWith({
        candidateId: id(101),
        name: "Synthetic 1",
        current: false,
        styleKey: style,
      });
    } finally {
      showModal.mockRestore();
    }
  });
});
