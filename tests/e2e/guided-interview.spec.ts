import { expectProjectCanvas } from "./project-canvas-contract";
import { sidebar, signedInSession } from "./account-check";
import { expect, test, type Page, type Route } from "@playwright/test";
import { accountProjectSchema, updateProjectInputSchema, type AccountProject } from "../../src/domain/project-api";
import type { ContextSnapshot, GuidedStage, GuidedTurn } from "../../src/domain/projects";
import { guidedReplySchema, type GuidedReply } from "../../src/domain/guided-interview";
import { strategyJobSchema, type StrategyJob, type StrategyOperation } from "../../src/domain/strategy-jobs";
import { generationRunSchema } from "../../src/domain/generations";
import {
  getNamingReadiness,
  nameIdentityKey,
  namingStrategyBasis,
  namingStrategyKey,
  type NamingSession,
} from "../../src/domain/project-naming";
import { projectNamingOverviewSchema } from "../../src/domain/naming-jobs";
import { namingGenerationFeedSchema } from "../../src/domain/naming-generation";
import type { NamingPreferencesV2 } from "../../src/domain/naming-brain-preferences";
import { captureUiEvidence } from "./ui-evidence";
import { emptyLogoWorkspace } from "../fixtures/empty-logo-workspace";

// The body the retired Strategy enqueue route took. The app now starts Strategy runs through
// /generations, so this mock keeps the old shape as a plain test type.
type EnqueueStrategyJob = {
  operation: StrategyOperation;
  expectedRevision: number;
  idempotencyKey: string;
  acceptedMaxCostMicrousd?: number;
  billingMode?: string;
  spendControl?: string;
  acceptedPolicyIdentity?: string;
};
const enqueueStrategyJobSchema = { parse: (value: unknown) => value as EnqueueStrategyJob };

// Dedicated headless-browser fixtures. Every API response is intercepted, and
// non-local requests are blocked before they can reach a host or a provider.
const owner = "aaaaaaaa-1111-4111-8111-111111111111";
const otherOwner = "dddddddd-1111-4111-8111-111111111111";
const projectId = "bbbbbbbb-1111-4111-8111-111111111111";
const when = "2026-10-14T10:00:00Z";
const initialPrompt = "Synthetic brief: a neighborhood kitchen serving seasonal lunches.";
const questions = {
  competitors: "Which brands should we keep as useful comparisons?",
  audience: "Who should this neighborhood kitchen serve first?",
  positioning: "How will you stand apart?",
  personality: "How should the brand sound and feel?",
  slogan: "Which slogan sounds like you?",
};
const operations = [
  { operation: "strategy.reformulate", maximumCostMicrousd: 122880, interviewVersion: 1 },
  { operation: "strategy.competitors", maximumCostMicrousd: 3142880, interviewVersion: 1 },
  { operation: "strategy.audience", maximumCostMicrousd: 200000, interviewVersion: 1 },
  { operation: "strategy.positioning", maximumCostMicrousd: 200000, interviewVersion: 1 },
  { operation: "strategy.personality", maximumCostMicrousd: 200000, interviewVersion: 1 },
  { operation: "strategy.slogan", maximumCostMicrousd: 200000, interviewVersion: 1 },
] as const;
const competitors = [
  {
    id: "eeeeeeee-1111-4111-8111-000000000001",
    name: "Table Next Door",
    relevance: "A local seasonal lunch alternative for the same neighborhood.",
    url: "https://table.example/",
    selected: false,
    origin: "research" as const,
    sources: [
      { url: "https://sources.example/table-profile", title: "Synthetic source: Table Next Door", retrievedAt: when },
    ],
  },
  {
    id: "eeeeeeee-1111-4111-8111-000000000002",
    name: "Everyday Pantry",
    relevance: "A nearby ready-to-eat option with a different service model.",
    url: "https://pantry.example/",
    selected: false,
    origin: "research" as const,
    sources: [
      { url: "https://sources.example/pantry-profile", title: "Synthetic source: Everyday Pantry", retrievedAt: when },
    ],
  },
];
const audiences = [
  {
    id: "ffffffff-1111-4111-8111-000000000001",
    label: "Nearby office workers",
    needs: ["A nourishing lunch within a short break", "Clear daily menus"],
    reason: "Their regular lunch routine fits the kitchen's location and service.",
    selected: false,
    origin: "proposal" as const,
    sources: [],
  },
  {
    id: "ffffffff-1111-4111-8111-000000000002",
    label: "Neighborhood families",
    needs: ["Flexible takeaway portions", "A welcoming place to stop"],
    reason: "They can return throughout the week for useful everyday meals.",
    selected: false,
    origin: "proposal" as const,
    sources: [],
  },
];
const personalities = [
  {
    id: "warm-guide",
    label: "The warm guide",
    profile: { sincerity: 90, excitement: 35, competence: 75, sophistication: 30, ruggedness: 10 },
    traits: ["Welcoming", "Practical", "Thoughtful"],
    toneExample: "Good food, a familiar face, and a little time for yourself.",
    expression: "Clear menu language with warm, direct invitations.",
  },
  {
    id: "curious-host",
    label: "The curious host",
    profile: { sincerity: 70, excitement: 80, competence: 65, sophistication: 45, ruggedness: 15 },
    traits: ["Curious", "Lively", "Open"],
    toneExample: "Something seasonal is on the table. Come try a bite.",
    expression: "Playful seasonal discoveries with friendly explanations.",
  },
];

const positionings = [
  {
    id: "pos-lunch",
    label: "Lunch made easy",
    payload: {
      angle: "Lunch made easy",
      statement: "For nearby office workers, the kitchen that makes a good seasonal lunch the easy choice.",
      why: "Pairs a daily need with a short walk.",
      leads: ["Seasonal", "Quick", "Nearby"],
    },
  },
  {
    id: "pos-table",
    label: "The neighborhood table",
    payload: {
      angle: "The neighborhood table",
      statement: "A kitchen run by neighbors, serving what is in season to the people around it.",
      why: "Makes the local, human scale the reason to choose it.",
      leads: ["Local", "Warm"],
    },
  },
];
const slogans = ["Seasonal lunch, around the corner.", "Good food, a short walk away.", "Lunch that knows the season."];

function fixtureProject(guided = true): AccountProject {
  return accountProjectSchema.parse({
    id: projectId,
    owner_id: owner,
    title: "Synthetic guided interview",
    scope: "complete_brand",
    current_revision: 1,
    created_at: when,
    context: {
      description: initialPrompt,
      intake: {
        step: "competitors",
        conversation: [{ id: "initial-prompt", kind: "user_message", text: initialPrompt, createdAt: when }],
        ...(guided
          ? {
              guidedInterview: {
                version: 1,
                stage: "competitors",
                turns: [
                  {
                    id: "initial-research",
                    userMessageId: "initial-prompt",
                    stage: "competitors",
                    purpose: "research",
                    inputRevision: 1,
                  },
                ],
                answers: [],
              },
            }
          : {}),
      },
    },
  });
}

function queuedJob(operation: StrategyOperation, revision: number, ordinal: number): StrategyJob {
  return strategyJobSchema.parse({
    id: `cccccccc-1111-4111-8111-${String(ordinal).padStart(12, "0")}`,
    owner_id: owner,
    project_id: projectId,
    operation,
    input_revision: revision,
    state: "queued",
    progress: 0,
    reserved_cost_microusd: operations.find((item) => item.operation === operation)?.maximumCostMicrousd ?? 200000,
    actual_cost_microusd: 0,
    error_code: null,
    cancel_requested_at: null,
    // Now, not a fixed past time: a queued run older than 20 seconds is sent again by the page.
    created_at: new Date().toISOString(),
    finished_at: null,
    results: [],
  });
}

function choiceReply(turn: GuidedTurn): Extract<GuidedReply, { kind: "choices" }> {
  const common = {
    turnId: turn.id,
    stage: turn.stage,
    kind: "choices",
    message: `Synthetic ${turn.stage} guidance from the saved brief.`,
    question: questions[turn.stage],
    selectionMode: ["positioning", "personality", "slogan"].includes(turn.stage) ? "single" : "multiple",
  };
  const options =
    turn.stage === "competitors"
      ? competitors.map((payload, index) => ({
          id: payload.id,
          label: payload.name,
          description: index
            ? "A useful adjacent example of everyday convenience."
            : "A close comparison for seasonal lunches and neighborhood familiarity.",
          stage: "competitors",
          payload,
          recommended: index === 0,
          recommendationReason:
            index === 0 ? "Its local lunch focus makes the comparison useful for your first decisions." : null,
        }))
      : turn.stage === "audience"
        ? audiences.map((payload, index) => ({
            id: payload.id,
            label: payload.label,
            description: index
              ? "Families living within an easy walk."
              : "People working within a short walk at lunchtime.",
            stage: "audience",
            payload,
            recommended: index === 0,
            recommendationReason: index === 0 ? "A repeated weekday need can support a focused opening offer." : null,
          }))
        : turn.stage === "positioning"
          ? positionings.map(({ id, label, payload }, index) => ({
              id,
              label,
              description: payload.statement,
              stage: "positioning",
              payload,
              recommended: index === 0,
              recommendationReason: index === 0 ? "It fits the weekday lunch need." : null,
            }))
          : turn.stage === "slogan"
            ? slogans.map((slogan, index) => ({
                id: `slogan-${index}`,
                label: slogan,
                description: "A short line",
                stage: "slogan",
                payload: { slogan },
                recommended: index === 0,
                recommendationReason: index === 0 ? "Warm and short." : null,
              }))
            : personalities.map(({ id, label, ...payload }, index) => ({
                id,
                label,
                description: index
                  ? "An energetic host who makes discovery feel easy."
                  : "A welcoming neighbor who makes good food feel uncomplicated.",
                stage: "personality",
                payload,
                recommended: index === 0,
                recommendationReason:
                  index === 0 ? "Warmth and practical confidence fit the everyday neighborhood promise." : null,
              }));
  return guidedReplySchema.parse({ ...common, options }) as Extract<GuidedReply, { kind: "choices" }>;
}

function completedJob(job: StrategyJob, guidance?: GuidedReply): StrategyJob {
  const message = guidance?.message ?? "Synthetic saved legacy response.";
  const proposal =
    job.operation === "strategy.reformulate"
      ? {
          message,
          activity: "Neighborhood kitchen",
          offering: "Seasonal lunches",
          knownAudience: "Neighbors",
          questions: [],
        }
      : job.operation === "strategy.competitors"
        ? { message, competitors }
        : job.operation === "strategy.audience"
          ? { message, segments: audiences }
          : job.operation === "strategy.personality"
            ? { message, personality: personalities[0]!.profile }
            : job.operation === "strategy.slogan"
              ? { message, slogans }
              : { message, positioning: positionings[0]!.payload.statement };
  return strategyJobSchema.parse({
    ...job,
    state: "succeeded",
    progress: 100,
    finished_at: when,
    results: [
      {
        stepKey: "response",
        output: {
          version: 1,
          provider: "openai",
          model: "synthetic-guided-model",
          responseId: `synthetic-${job.id}`,
          requestId: null,
          generatedAt: when,
          usage: {
            inputTokens: 50,
            outputTokens: 40,
            cachedInputTokens: 0,
            cacheWriteInputTokens: 0,
            webSearchCalls: job.operation === "strategy.competitors" ? 1 : 0,
          },
          operation: job.operation,
          proposal,
          ...(guidance ? { guidance } : {}),
        },
      },
    ],
  });
}

/** A Strategy request the way /generations shows it: status, timing and the verified result. */
function engineRun(job: StrategyJob) {
  const stopping = job.state === "cancel_requested";
  return generationRunSchema.parse({
    id: job.id,
    kind: job.operation,
    status: stopping ? "running" : job.state,
    credits: 1,
    errorCode: job.error_code,
    cancelRequested: stopping || job.state === "cancelled",
    createdAt: job.created_at,
    finishedAt: job.finished_at,
    inputRevision: job.input_revision,
    outputs: job.results.map((result) => ({ key: "result", output: result.output })),
  });
}

async function json(route: Route, value: unknown, status = 200) {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(value) });
}

type FixtureState = {
  project: AccountProject;
  owner: string;
  /** Engine runs, read through /generations. */
  jobs: StrategyJob[];
  /** Requests made before the generation engine, still listed by the Strategy overview. */
  legacyJobs: StrategyJob[];
  /** Every start request sent, including a repeat of a key that only returns its run. */
  startPosts: ReturnType<typeof enqueueStrategyJobSchema.parse>[];
  enqueues: ReturnType<typeof enqueueStrategyJobSchema.parse>[];
  patches: ReturnType<typeof updateProjectInputSchema.parse>[];
  creates: unknown[];
  cancels: string[];
  unhandledWrites: string[];
  externalRequests: string[];
  snapshots: Map<number, ContextSnapshot>;
  queueStatus: number;
  queueReplies: number;
  overviewStatus: number;
  overviewReads: number;
  patchStatus: number;
  losePatchAcknowledgement: boolean;
  commitBeforeQueueFailure: boolean;
  enqueueGate: Promise<void> | null;
  pendingReply: GuidedReply | null;
  runtimeUnavailable: boolean;
  uncapped: boolean;
  unavailableReason: "worker_unavailable" | "budget_unavailable" | "request_unresolved" | "request_active";
  /** The naming questions were answered and saved (names exist only after that). */
  namingAnswered: boolean;
};
const scenarios = new WeakMap<Page, FixtureState>();

/** Naming answers saved through every question (approaches, directness, then length and text): the review step. */
const answeredNaming: NamingPreferencesV2 = {
  version: 2,
  creativeLocale: "en",
  notes: "",
  minimumGraphemes: null,
  maximumGraphemes: null,
  approaches: ["real_words"],
  directness: "all",
  sourceLanguages: [],
  heritageNotes: "",
  culturalNotes: "",
  requiredText: [],
  excludedText: [],
};

/**
 * Owner-bound read fixture for the continuous Strategy to Naming handoff. Without saved naming answers, the naming
 * questions start at the first one; with them (and the checkpoint the page saves as each question is confirmed),
 * the questions are done and Send belongs to the names.
 */
function namingOverview(state: FixtureState) {
  const answered = state.namingAnswered;
  const session: NamingSession = {
    ownerId: owner,
    projectId,
    revision: 1,
    currentPreferencesVersion: answered ? 1 : 0,
    latestBatchSequence: 0,
    currentSelectionId: null,
    viewRevision: 1,
    viewState: {
      pane: "results",
      conversationOpen: true,
      filter: "all",
      query: "",
      visibleBatchId: null,
      scrollCandidateId: null,
      workshopCandidateId: null,
      ...(answered
        ? {
            namingChat: {
              version: 1,
              preferencesVersion: 1,
              confirmed: {
                approaches: JSON.stringify(answeredNaming.approaches),
                directness: JSON.stringify(answeredNaming.directness),
                length: JSON.stringify([null, null]),
                fragments: JSON.stringify([[], []]),
              },
            },
          }
        : {}),
    },
    createdAt: when,
    updatedAt: when,
  };
  return projectNamingOverviewSchema.parse({
    project: state.project,
    readiness: getNamingReadiness(state.project.context, state.project.scope),
    session,
    preferences: answered
      ? {
          ownerId: owner,
          projectId,
          version: 1,
          preferences: { ...answeredNaming, creativeLocale: state.project.context.creativeLocale },
          createdAt: when,
        }
      : null,
    currentSelection: null,
    batches: { ownerId: owner, projectId, items: [], nextCursor: null },
    candidates: { ownerId: owner, projectId, items: [], nextCursor: null },
    availability: { status: "unavailable", operation: "naming.generate", reason: "naming_policy_unavailable" },
    jobs: [],
    screening: {
      domains: { status: "not_checked", reason: "integration_unavailable" },
      handles: { status: "not_checked", reason: "integration_unavailable" },
      trademarks: { status: "not_checked", reason: "integration_unavailable" },
    },
  });
}

async function fixtures(
  page: Page,
  { guided = true, seeded = false }: { guided?: boolean; seeded?: boolean } = {},
): Promise<FixtureState> {
  const project = fixtureProject(guided);
  const state: FixtureState = {
    project,
    owner,
    jobs: seeded
      ? [
          completedJob(
            queuedJob("strategy.competitors", 1, 1),
            choiceReply(project.context.intake.guidedInterview!.turns[0]!),
          ),
        ]
      : [],
    legacyJobs: [],
    startPosts: [],
    enqueues: [],
    patches: [],
    creates: [],
    cancels: [],
    unhandledWrites: [],
    externalRequests: [],
    snapshots: new Map([[1, project.context]]),
    queueStatus: 202,
    queueReplies: 0,
    overviewStatus: 200,
    overviewReads: 0,
    patchStatus: 200,
    losePatchAcknowledgement: false,
    commitBeforeQueueFailure: false,
    enqueueGate: null,
    pendingReply: null,
    runtimeUnavailable: false,
    uncapped: false,
    unavailableReason: "worker_unavailable",
    namingAnswered: false,
  };
  await page.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname,
      method = request.method();
    if (url.hostname !== "127.0.0.1") {
      state.externalRequests.push(url.origin);
      return route.abort("blockedbyclient");
    }
    if (!path.startsWith("/api/")) return route.continue();
    const availability = state.runtimeUnavailable
      ? { status: "unavailable", operations: [], reason: state.unavailableReason }
      : {
          status: "available",
          operations: state.uncapped
            ? operations.map((item, index) => ({
                operation: item.operation,
                billingMode: "openai_api",
                spendControl: "uncapped",
                policyIdentity: String(index + 1).repeat(64),
                interviewVersion: 1,
              }))
            : operations,
        };
    if (path === "/api/session") return json(route, signedInSession(state.owner));
    if (path === "/api/account/profile")
      return json(route, {
        profile: {
          ownerId: state.owner,
          email: "synthetic@example.test",
          revision: 0,
          updatedAt: null,
          values: { fullName: "", timeZone: "UTC", dateFormat: "friendly" },
        },
      });
    if (path === "/api/strategy") return json(route, { availability });
    if (state.owner !== owner) return json(route, {}, 404);
    if (path === `/api/projects/${projectId}/logo` && method === "GET")
      return json(route, emptyLogoWorkspace(state.project));
    // Owner-bound read fixtures for the continuous Strategy to Naming handoff.
    // No Naming admission or preference mutation is accepted by this fixture.
    if (path === `/api/projects/${projectId}/naming` && method === "GET") return json(route, namingOverview(state));
    if (path === `/api/projects/${projectId}/naming/feed` && method === "GET")
      return json(route, {
        feed: namingGenerationFeedSchema.parse({
          version: 2,
          projectId,
          availability: { status: "unavailable", code: "synthetic_unavailable" },
          run: null,
          entries: [],
          nextCursor: null,
        }),
      });
    if (path === `/api/projects/${projectId}/naming/custom` && method === "GET")
      return json(route, { ownerId: owner, projectId, items: [], nextCursor: null });
    if (path === "/api/projects/page") return json(route, { ownerId: owner, items: [], nextCursor: null });
    if (path === "/api/home/attachments/capability")
      return json(route, { ownerId: owner, policy: null, reason: "Synthetic fixture: file storage unavailable." });
    if (path === `/api/projects/${projectId}/idea-source` || path === `/api/projects/${projectId}/standalone-source`)
      return json(route, { ownerId: owner, projectId, source: null });
    if (path === `/api/projects/${projectId}/idea-attachments`)
      return json(route, { ownerId: owner, projectId, items: [], nextCursor: null });
    if (path === "/api/projects" && method === "POST") {
      const body = request.postDataJSON();
      state.creates.push(body);
      state.project = accountProjectSchema.parse({
        ...body,
        id: projectId,
        owner_id: owner,
        current_revision: 1,
        created_at: when,
      });
      state.snapshots.set(1, state.project.context);
      return json(route, { project: state.project }, 201);
    }
    if (path === `/api/projects/${projectId}` && method === "GET") return json(route, { project: state.project });
    if (path === `/api/projects/${projectId}` && method === "PATCH") {
      const body = updateProjectInputSchema.parse(request.postDataJSON());
      state.patches.push(body);
      if (state.patchStatus !== 200) return json(route, {}, state.patchStatus);
      if (body.expectedRevision !== state.project.current_revision) return json(route, {}, 409);
      state.project = accountProjectSchema.parse({
        ...state.project,
        title: body.title ?? state.project.title,
        context: body.context,
        current_revision: state.project.current_revision + 1,
      });
      state.snapshots.set(state.project.current_revision, state.project.context);
      if (state.losePatchAcknowledgement) {
        state.losePatchAcknowledgement = false;
        return route.abort("failed");
      }
      return json(route, {
        revision: {
          project_id: projectId,
          owner_id: owner,
          revision: state.project.current_revision,
          context: state.project.context,
          input_hash: "synthetic-guided-input",
          created_at: when,
        },
      });
    }
    // Strategy requests are generation engine runs: started, read and stopped through /generations.
    // The Strategy overview only says whether the step is available (and lists requests made before
    // the engine, which this fixture keeps in legacyJobs).
    if (path === `/api/projects/${projectId}/strategy` && method === "GET") {
      state.overviewReads += 1;
      return json(
        route,
        state.overviewStatus === 200 ? { availability, jobs: state.legacyJobs } : {},
        state.overviewStatus,
      );
    }
    if (path === `/api/projects/${projectId}/generations` && method === "GET") {
      state.overviewReads += 1;
      return json(route, state.overviewStatus === 200 ? { runs: state.jobs.map(engineRun) } : {}, state.overviewStatus);
    }
    if (path === "/api/credits" && method === "GET")
      return json(route, { credits: { planId: "free", balance: 30, periodEnd: "2026-11-01T00:00:00Z" } });
    if (path === `/api/projects/${projectId}/generations` && method === "POST") {
      const sent = request.postDataJSON() as {
        kind: StrategyOperation;
        idempotencyKey: string;
        input: { expectedRevision: number };
      };
      const body = enqueueStrategyJobSchema.parse({
        operation: sent.kind,
        expectedRevision: sent.input.expectedRevision,
        idempotencyKey: sent.idempotencyKey,
      });
      state.startPosts.push(body);
      let job = state.jobs.find(
        (item) => item.operation === body.operation && item.input_revision === body.expectedRevision,
      );
      // The same key returns the run it already made: only a new run is an admission.
      if (job && state.queueStatus === 202) return json(route, { run: engineRun(job) });
      state.enqueues.push(body);
      if (state.queueStatus !== 202 && !state.commitBeforeQueueFailure) return json(route, {}, state.queueStatus);
      if (body.expectedRevision !== state.project.current_revision) return json(route, {}, 409);
      if (!job) {
        job = queuedJob(body.operation, body.expectedRevision, state.jobs.length + 1);
        state.jobs.push(job);
      }
      if (state.enqueueGate) await state.enqueueGate;
      if (state.pendingReply) {
        job = completedJob(job, state.pendingReply);
        state.jobs = state.jobs.map((item) => (item.id === job!.id ? job! : item));
      }
      await json(route, state.queueStatus === 202 ? { run: engineRun(job) } : {}, state.queueStatus);
      state.queueReplies += 1;
      return;
    }
    const stopped = state.jobs.find((item) => path === `/api/projects/${projectId}/generations/${item.id}/cancel`);
    if (stopped && method === "POST") {
      state.cancels.push(stopped.id);
      const cancelled = strategyJobSchema.parse({
        ...stopped,
        state: "cancelled",
        cancel_requested_at: when,
        finished_at: when,
      });
      state.jobs = state.jobs.map((item) => (item.id === stopped.id ? cancelled : item));
      return json(route, { run: engineRun(cancelled) });
    }
    if (!["GET", "HEAD"].includes(method)) state.unhandledWrites.push(`${method} ${path}`);
    return json(route, {}, 404);
  });
  scenarios.set(page, state);
  return state;
}

function currentTurn(state: FixtureState, job = state.jobs.at(-1)!): GuidedTurn {
  const turn = state.snapshots
    .get(job.input_revision)
    ?.intake.guidedInterview?.turns.find((item) => item.inputRevision === job.input_revision);
  if (!turn) throw new Error(`Synthetic request ${job.id} has no saved turn at revision ${job.input_revision}`);
  return turn;
}

function completeLatest(state: FixtureState, reply?: GuidedReply) {
  const job = state.jobs.at(-1)!;
  state.jobs[state.jobs.length - 1] = completedJob(job, reply ?? choiceReply(currentTurn(state, job)));
}

async function openProject(page: Page) {
  await page.goto(`/brands/account/${projectId}`);
}

async function openHomeAndSend(page: Page, prompt = initialPrompt) {
  await Promise.all([
    page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/strategy" && response.request().method() === "GET",
    ),
    page.goto("/"),
  ]);
  await page.getByRole("textbox", { name: "Your prompt", exact: true }).fill(prompt);
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
}

function researchCard(page: Page) {
  return page.getByRole("status", { name: "Researching your competitors", exact: true });
}

/** Embel working on a reply: the research card for competitors, the thinking line otherwise. */
function working(page: Page) {
  return page
    .locator(".e-thinking[role=status]")
    .or(page.getByRole("status", { name: "Researching your competitors", exact: true }));
}

function widget(page: Page, stage: GuidedStage) {
  return page.getByRole("group", { name: questions[stage], exact: true });
}

/** The reply box's Send, named for the step it opens. It confirms a multi-choice answer (competitors, audience); a
 * single-choice question (positioning, personality, slogan) answers with one click on its option, and Send stays
 * off until then. */
const continueTo: Record<GuidedStage, string> = {
  competitors: "Continue to Audience",
  audience: "Continue to Positioning",
  positioning: "Continue to Voice",
  personality: "Continue to Name",
  slogan: "Continue to Identity",
};
function sendButton(page: Page, stage: GuidedStage) {
  return page.getByRole("form", { name: "Reply", exact: true }).getByRole("button", { name: continueTo[stage] });
}
async function sendChoice(page: Page, stage: GuidedStage) {
  await sendButton(page, stage).click();
}
function userMessage(page: Page, text: string) {
  // The bubble also holds the brief's edit field with the same text: match the shown paragraph.
  return page.locator(".e-turn--user .e-turn__bubble").getByText(text, { exact: true }).and(page.locator("p"));
}

async function expectSingleWidget(page: Page, stage: GuidedStage) {
  await expect(widget(page, stage)).toBeVisible();
  await expect(page.locator("fieldset.guided-choices")).toHaveCount(1);
}

/** The reply box's dock: the question attached on top of it (title, hint, options, secondary actions) and the
 * reply form itself. The options are outside the form and outside the conversation log. */
function questionDock(page: Page) {
  return page.locator("[data-conversation-dock]");
}

async function expectReplyArrivalInViewport(page: Page, stage: GuidedStage, firstChoiceLabel: string) {
  // Assert before any interaction: Playwright clicks/focus would otherwise hide
  // a scroll regression by bringing an offscreen question or card into view.
  await expectSingleWidget(page, stage);
  // The window itself never scrolls (the conversation scrolls inside the layout): the sidebar, or below 1024 px
  // the button that opens it, stays in view.
  const openMenu = page.getByRole("button", { name: "Open the menu", exact: true });
  await expect((await openMenu.isVisible()) ? openMenu : sidebar(page)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expectProjectCanvas(page);
  // The question's title heads the options attached to the reply box; the group of options carries the same name.
  const question = questionDock(page).getByRole("heading", { name: questions[stage], exact: true });
  await expect(question).toHaveText(questions[stage]);
  await expect(question).toBeInViewport({ ratio: 1 });
  await expect(widget(page, stage).getByText(firstChoiceLabel, { exact: true })).toBeInViewport({ ratio: 1 });
  // The options sit on the reply box, never in the conversation log, where they would be announced as messages.
  await expect(questionDock(page).getByRole("group", { name: questions[stage], exact: true })).toBeVisible();
  await expect(page.getByRole("log", { name: "Conversation", exact: true }).locator("fieldset")).toHaveCount(0);
}

async function expectRequest(state: FixtureState, count: number, operation: StrategyOperation) {
  await expect.poll(() => state.enqueues.length).toBe(count);
  const enqueue = state.enqueues.at(-1)!;
  expect(enqueue).toMatchObject({ operation, expectedRevision: state.project.current_revision });
  const turn = currentTurn(state);
  expect(turn.inputRevision).toBe(enqueue.expectedRevision);
  expect(turn.purpose === "message" ? "strategy.reformulate" : `strategy.${turn.stage}`).toBe(operation);
}

async function expectNoLegacyClutter(page: Page) {
  await expect(page.getByRole("navigation", { name: "Project stages", exact: true })).toHaveCount(0);
  await expect(page.getByText("Project details and saving", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Project context", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^Apply (response|competitor research|audience proposal|personality proposal)$/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View latest AI activity", exact: true })).toHaveCount(0);
  await expect(page.locator(".conversation-result-navigation, .strategy-proposal-details")).toHaveCount(0);
  await expect(page.locator(".project-details-disclosure")).toHaveCount(0);
  // The side chat's own controls were replaced by the results panel's (Hide the conversation, Close the panel).
  await expect(page.getByRole("button", { name: /^(Hide chat|Show chat|Resize chat)$/u })).toHaveCount(0);
  await expect(
    page.getByText(/Sending uses OpenAI|Reserved limit|OpenAI is processing this saved version|Step [1-4] of 4/),
  ).toHaveCount(0);
}

/** The Workspace's one reply box, also while the naming questions are open. */
async function expectComposerInViewport(page: Page, sendName = "Send prompt") {
  const composer = page.getByRole("textbox", { name: "Message Embel", exact: true });
  await expect(composer).toBeVisible();
  // With nothing typed, the send control is named for what it does: Start research, Continue to Audience.
  const send = page
    .getByRole("form", { name: "Reply", exact: true })
    .getByRole("button", { name: sendName, exact: true });
  await expect(send).toBeVisible();
  const bounds = await send.boundingBox();
  expect(bounds).not.toBeNull();
  // Send is the small icon button (--button-height-sm, 36 px); an ::after overlay widens what it answers to the
  // 44 px touch target (--target-min). Measure both, and hit-test the edges of the 44 px area.
  const sizes = await send.evaluate((element) => {
    const root = getComputedStyle(document.documentElement),
      after = getComputedStyle(element, "::after");
    return {
      button: parseFloat(root.getPropertyValue("--button-height-sm")),
      target: parseFloat(root.getPropertyValue("--target-min")),
      after: after.content !== "none" && after.position === "absolute",
    };
  });
  expect(sizes).toEqual({ button: 36, target: 44, after: true });
  expect(bounds!.width).toBe(sizes.button);
  expect(bounds!.height).toBe(sizes.button);
  const reach = sizes.target / 2 - 1,
    centre = { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 };
  const hits = await send.evaluate(
    (element, points) => points.map(([x, y]) => element.contains(document.elementFromPoint(x!, y!))),
    [
      [centre.x - reach, centre.y],
      [centre.x + reach, centre.y],
      [centre.x, centre.y - reach],
      [centre.x, centre.y + reach],
    ],
  );
  // Soft, so a short touch target is reported without hiding what the rest of the test checks.
  expect
    .soft(hits, "Send answers a 44 px touch target: left, right, top and bottom edges")
    .toEqual([true, true, true, true]);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test("the first prompt stays in place through the handoff from Home to Strategy", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "phone layout is on hold");
  const state = await fixtures(page);
  let finishCreate!: () => void, finishProjectRead!: () => void;
  const creating = new Promise<void>((resolve) => {
    finishCreate = resolve;
  });
  const reading = new Promise<void>((resolve) => {
    finishProjectRead = resolve;
  });
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() === "POST") await creating;
    await route.fallback();
  });
  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() === "GET") await reading;
    await route.fallback();
  });
  const visits: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) visits.push(frame.url());
  });
  try {
    const prompt = "A visual learning app with interactive lessons, realistic 3D models, videos and games.";
    await openHomeAndSend(page, prompt);
    const bubble = userMessage(page, prompt);
    const composer = page.getByRole("textbox", { name: "Message Embel", exact: true });
    await expect(page.getByText("Saving your project…", { exact: true })).toBeVisible();
    await expect(bubble).toBeInViewport({ ratio: 1 });
    const before = await bubble.boundingBox(),
      beforeComposer = await composer.boundingBox();
    finishCreate();
    // Hold both project re-reads. The confirmed new project must render immediately.
    await expect(page).toHaveURL(`/brands/account/${projectId}?view=strategy`);
    await expect(page.getByRole("button", { name: "Stop research", exact: true })).toBeVisible();
    await expect(bubble).toBeInViewport({ ratio: 1 });
    await expect(composer).toBeInViewport({ ratio: 1 });
    const after = await bubble.boundingBox(),
      afterComposer = await composer.boundingBox();
    expect(Math.abs(before!.y - after!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(before!.x - after!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(beforeComposer!.y - afterComposer!.y)).toBeLessThanOrEqual(1);
    expect(visits).not.toContain(`${new URL(page.url()).origin}/brands/account/${projectId}`);
    expect(state.creates).toHaveLength(1);
    await expect.poll(() => state.enqueues.length).toBe(1);
  } finally {
    finishCreate();
    finishProjectRead();
  }
});

for (const length of ["short", "long"] as const)
  test(`guided interview: the chat opens for a ${length} prompt while the first enqueue acknowledgement is pending`, async ({
    page,
  }, info) => {
    test.skip(info.project.name === "mobile" && length === "long", "phone layout is on hold");
    const state = await fixtures(page);
    let release!: () => void;
    state.enqueueGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const submittedPrompt = length === "long" ? initialPrompt.repeat(50) : initialPrompt;
    try {
      await openHomeAndSend(page, submittedPrompt);
      await expect.poll(() => state.enqueues.length).toBe(1);
      await expect(userMessage(page, submittedPrompt)).toBeVisible();
      await expect(researchCard(page)).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toBeVisible();
      await expect(page.locator(".guided-research-screen")).toHaveCount(0);
    } finally {
      release();
    }
    await expect(page).toHaveURL(`/brands/account/${projectId}?view=strategy`);
    expect(state.creates).toHaveLength(1);
    expect(state.enqueues).toHaveLength(1);
  });

test("managed Strategy fixture: Home consent survives saved research and reload without a monetary ceiling or duplicate admission", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const state = await fixtures(page);
  state.uncapped = true;
  await openHomeAndSend(page);
  await expect(page).toHaveURL(`/brands/account/${projectId}?view=strategy`);
  await expect.poll(() => state.enqueues.length).toBe(1);
  // An engine start names the saved revision and nothing else: no ceiling, no billing mode.
  expect(state.enqueues[0]).toEqual({
    operation: "strategy.competitors",
    expectedRevision: 1,
    idempotencyKey: `strategy.engine.v1:${projectId}:1:strategy.competitors`,
  });
  await expect(working(page)).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/up to \$|Reserved limit|USD per request/);
  await page.reload();
  await expect(working(page)).toBeVisible();
  expect(state.enqueues).toHaveLength(1);
  completeLatest(state);
  await expect(widget(page, "competitors")).toBeVisible();
  await widget(page, "competitors").getByRole("checkbox").first().check();
  await sendChoice(page, "competitors");
  await expect.poll(() => state.enqueues.length).toBe(2);
  expect(state.enqueues[1]).toEqual({
    operation: "strategy.audience",
    expectedRevision: 2,
    idempotencyKey: `strategy.engine.v1:${projectId}:2:strategy.audience`,
  });
  await page.reload();
  await expect(working(page)).toBeVisible();
  expect(state.enqueues).toHaveLength(2);
  expect(state.externalRequests).toEqual([]);
  expect(state.unhandledWrites).toEqual([]);
  expect(errors).toEqual([]);
  await captureUiEvidence(page, info);
});

test("guided interview: Home opens the conversation and keeps the prompt and thinking mark visible until the durable result", async ({
  page,
}, info) => {
  const state = await fixtures(page);
  await openHomeAndSend(page);
  await expect(page).toHaveURL(`/brands/account/${projectId}?view=strategy`);
  await expectRequest(state, 1, "strategy.competitors");
  expect(state.creates).toHaveLength(1);
  expect(state.project.context.description).toBe(initialPrompt);
  expect(state.project.context.intake.guidedInterview).toMatchObject({ version: 1, stage: "competitors", answers: [] });
  const loading = researchCard(page);
  await expect(loading).toBeVisible();
  await expect(userMessage(page, initialPrompt)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toBeVisible();
  await expect(page.locator(".guided-research-screen")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop research", exact: true })).toBeEnabled();
  await expect(page.locator("fieldset.guided-choices")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("guided-research-pending.png"), fullPage: true, scale: "css" });
  state.jobs[0] = strategyJobSchema.parse({ ...state.jobs[0], state: "running", progress: 40 });
  await page.reload();
  await expect(loading).toBeVisible();
  expect(state.enqueues).toHaveLength(1);
  completeLatest(state);
  await expectReplyArrivalInViewport(page, "competitors", "Table Next Door");
  await page.screenshot({ path: info.outputPath("guided-competitor-arrival-viewport.png"), scale: "css" });
  await expect(loading).toHaveCount(0);
  await expect(widget(page, "competitors").getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(sendButton(page, "competitors")).toBeDisabled();
  await expect(widget(page, "competitors").getByText("Recommended", { exact: true })).toHaveCount(1);
  await expect(widget(page, "competitors").getByText("Why we recommend it", { exact: true })).toHaveCount(0);
  const references = page.getByRole("group", { name: "References for Table Next Door", exact: true });
  await expect(references.getByRole("link", { name: /Visit website/ })).toHaveAttribute(
    "href",
    "https://table.example/",
  );
  await expect(references.getByRole("link", { name: /sources\.example/ })).toHaveAttribute(
    "href",
    "https://sources.example/table-profile",
  );
  await expectNoLegacyClutter(page);
  await expectComposerInViewport(page, continueTo.competitors);
  await page.screenshot({ path: info.outputPath("guided-competitor-choices.png"), fullPage: true, scale: "css" });
  expect(state.enqueues).toHaveLength(1);
  expect(state.externalRequests).toEqual([]);
  expect(state.unhandledWrites).toEqual([]);
});

for (const [reason, message] of [
  ["budget_unavailable", "No AI requests are available for this account."],
  [
    "request_unresolved",
    "A previous request needs review before another can start. Check its status before trying again.",
  ],
  ["request_active", "A request is already in progress. Wait for it to finish, then check status."],
] as const)
  test(`guided interview: first-turn ${reason} shows its reason and rechecks without creating work`, async ({
    page,
  }, info) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const consoleMessages: string[] = [];
    page.on("console", (message) => {
      if (["warning", "error"].includes(message.type())) consoleMessages.push(`${message.type()}: ${message.text()}`);
    });
    const state = await fixtures(page, { guided: false });
    state.runtimeUnavailable = true;
    state.unavailableReason = reason;
    await openProject(page);
    await expect(page).toHaveURL(new RegExp(`/brands/account/${projectId}$`));
    await expect(page).toHaveTitle(/Embel/);
    await expect(page.locator("nextjs-portal")).toHaveCount(0);
    const notice = page.locator(".guided-conversation-error");
    await expect(notice).toContainText(message);
    await expect(notice).not.toContainText("Your brief is saved");
    await expect(page.getByRole("button", { name: "Start competitor research", exact: true })).toHaveCount(0);
    await expect(working(page)).toHaveCount(0);
    await expectComposerInViewport(page, "Start research");
    await page.screenshot({ path: info.outputPath(`strategy-first-turn-${reason}.png`), scale: "css" });
    state.runtimeUnavailable = false;
    await page.getByRole("button", { name: "Check status", exact: true }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start competitor research", exact: true })).toHaveCount(0);
    await info.attach("browser-console", { body: JSON.stringify(consoleMessages), contentType: "application/json" });
    expect(state.enqueues).toEqual([]);
    expect(state.patches).toEqual([]);
    expect(state.creates).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

for (const reason of ["request_unresolved", "request_active"] as const)
  test(`guided interview: failed research waits for ${reason} to clear before offering retry`, async ({ page }) => {
    const state = await fixtures(page);
    state.runtimeUnavailable = true;
    state.unavailableReason = reason;
    state.jobs = [
      strategyJobSchema.parse({
        ...queuedJob("strategy.competitors", 1, 1),
        state: "failed",
        error_code: "provider_error",
        finished_at: when,
      }),
    ];
    await openProject(page);
    await expect(userMessage(page, initialPrompt)).toBeVisible();
    await expect(page.locator(".guided-conversation-error")).toContainText(
      reason === "request_unresolved" ? "A previous request needs review" : "A request is already in progress",
    );
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
    await expect(page.locator(".guided-conversation-error")).not.toContainText("You can retry research");
    state.runtimeUnavailable = false;
    await page.getByRole("button", { name: "Check status", exact: true }).click();
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeEnabled();
    expect(state.enqueues).toEqual([]);
    expect(state.patches).toEqual([]);
  });

test("guided interview: unavailable AI still saves a Brand and permits acknowledged brief edits", async ({ page }) => {
  const state = await fixtures(page, { guided: false });
  state.runtimeUnavailable = true;
  await openHomeAndSend(page);
  await expect(page).toHaveURL(`/brands/account/${projectId}?view=strategy`);
  await expect(page.getByRole("button", { name: "Start competitor research", exact: true })).toHaveCount(0);
  await expect(
    page.getByText("AI replies are unavailable right now. You can still edit and save your project.", { exact: false }),
  ).toBeVisible();
  await expect(working(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Edit brief", exact: true }).click();
  const brief = page.getByRole("textbox", { name: "Brief description", exact: true });
  await expect(brief).toBeEditable();
  await brief.fill("A saved Brand correction while AI is unavailable.");
  await expect.poll(() => state.project.context.description).toBe("A saved Brand correction while AI is unavailable.");
  await expect(page.getByRole("dialog", { name: "Edit current brief", exact: true }).getByRole("status")).toHaveText(
    "Saved",
  );
  await page.reload();
  await page.getByRole("button", { name: "Edit brief", exact: true }).click();
  await expect(brief).toHaveValue("A saved Brand correction while AI is unavailable.");
  expect(state.creates).toHaveLength(1);
  expect(state.enqueues).toHaveLength(0);
  expect(state.project.context.intake.guidedInterview).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem("fluid.local-drafts.v1"))).toBeNull();
});

test("competitor cards keep their selection, descriptions and sources across suggestion rounds", async ({
  page,
}, info) => {
  const state = await fixtures(page, { seeded: true });
  await openProject(page);
  const group = widget(page, "competitors");
  // Add and Suggest more sit under the options, in the question attached to the reply box.
  const area = questionDock(page);
  const previous = group.getByRole("checkbox", { name: competitors[0]!.name, exact: true });
  await previous.check();
  await area.getByRole("button", { name: "Add a competitor" }).click();
  await area.getByRole("textbox", { name: "Competitor name" }).fill("Coursera");
  await area.getByRole("textbox", { name: /Website/ }).fill("https://coursera.org/");
  await area.getByRole("button", { name: "Add competitor" }).click();
  // Adding a competitor asks Embel to research it, in the same save, which keeps it and the earlier choice.
  await expectRequest(state, 1, "strategy.competitors");
  expect(
    state.project.context.competitors
      .filter((item) => item.selected)
      .map((item) => item.name)
      .sort(),
  ).toEqual(["Coursera", competitors[0]!.name].sort());
  // While Embel researches, the options are put away (they appear only when ready) and Stop takes Send's place,
  // so nothing else can be asked meanwhile.
  await expect(page.getByRole("button", { name: "Stop research", exact: true })).toBeVisible();
  await expect(group).toHaveCount(0);
  await expect(area.getByRole("button", { name: "Add a competitor" })).toHaveCount(0);
  await expect(area.getByRole("button", { name: "Suggest more" })).toHaveCount(0);
  const reply = choiceReply(currentTurn(state));
  const fresh = structuredClone(reply.options[0]!);
  if (fresh.stage !== "competitors") throw Error("Expected a competitor choice");
  fresh.id = fresh.payload.id = "eeeeeeee-1111-4111-8111-000000000099";
  fresh.label = fresh.payload.name = "Fresh Table";
  completeLatest(state, { ...reply, options: [fresh] });
  await expect(group.getByRole("checkbox", { name: "Fresh Table" })).toBeVisible();
  await expect(group.getByRole("checkbox", { name: "Coursera", exact: true })).toBeChecked();
  await expect(previous).toBeChecked();
  // A second round, asked for with Suggest more, adds to the same list.
  await area.getByRole("button", { name: "Suggest more" }).click();
  await expectRequest(state, 2, "strategy.competitors");
  const second = structuredClone(fresh);
  second.id = second.payload.id = "eeeeeeee-1111-4111-8111-000000000098";
  second.label = second.payload.name = "Second Table";
  completeLatest(state, { ...choiceReply(currentTurn(state)), options: [second] });
  await expect(group.getByRole("checkbox", { name: "Second Table" })).toBeVisible();
  await expect(group.getByRole("checkbox", { name: "Fresh Table" })).not.toBeChecked();
  await expect(previous).toBeChecked();
  const previousCard = group
    .locator(".guided-option")
    .filter({ has: page.getByRole("checkbox", { name: competitors[0]!.name, exact: true }) });
  await expect(
    previousCard.getByText("A close comparison for seasonal lunches and neighborhood familiarity."),
  ).toBeVisible();
  await expect(previousCard.getByText("Recommended", { exact: true })).toBeVisible();
  await expect(previousCard.getByRole("link", { name: /sources\.example/ })).toBeVisible();
  const manualCard = group
    .locator(".guided-option")
    .filter({ has: page.getByRole("checkbox", { name: "Coursera", exact: true }) });
  await expect(manualCard.getByRole("link", { name: /Visit website/ })).toHaveAttribute(
    "href",
    "https://coursera.org/",
  );
  await expect(manualCard.getByRole("checkbox")).toBeChecked();
  const lists = group.locator(":scope > div");
  await expect(lists).toHaveCount(1);
  await expect(lists.getByRole("checkbox")).toHaveCount(5);
  await expect(page.getByRole("heading", { name: "Brand strategy", exact: true })).toHaveCount(0);
  await expect(page.getByText("You can also write your own answer below.")).toHaveCount(0);
  await previousCard.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("unified-competitors.png"), scale: "css" });
  await sendChoice(page, "competitors");
  await expectRequest(state, 3, "strategy.audience");
  expect(
    state.project.context.competitors
      .filter((item) => item.selected)
      .map((item) => item.name)
      .sort(),
  ).toEqual(["Coursera", competitors[0]!.name].sort());
  const confirmed = page.locator(".conversation-folded").filter({ hasText: "Coursera" });
  await expect(confirmed.locator("summary")).toContainText("2 kept");
  await expect(confirmed).toContainText(competitors[0]!.name);
});

test("guided interview: explicit selections save, reload, and finish Strategy with positioning before personality", async ({
  page,
}, info) => {
  const state = await fixtures(page, { seeded: true });
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  const firstChoice = widget(page, "competitors").getByRole("checkbox", { name: "Table Next Door", exact: true });
  await firstChoice.focus();
  await page.keyboard.press("Space");
  await expect(firstChoice).toBeChecked();
  expect(state.enqueues).toHaveLength(0);
  expect(state.patches).toHaveLength(0);
  await sendChoice(page, "competitors");
  await expectRequest(state, 1, "strategy.audience");
  expect(state.project.context.competitorReviewComplete).toBe(true);
  expect(state.project.context.competitors.filter((item) => item.selected).map((item) => item.id)).toEqual([
    competitors[0]!.id,
  ]);
  expect(state.project.context.intake.guidedInterview?.answers[0]).toMatchObject({
    stage: "competitors",
    optionIds: [competitors[0]!.id],
    customText: null,
  });
  await page.reload();
  // The confirmed answer is folded in the chat; its Change answer button sits inside the closed fold.
  await expect(
    page.getByRole("button", { name: `Change answer: ${questions.competitors}`, exact: true, includeHidden: true }),
  ).toBeAttached();
  expect(state.enqueues).toHaveLength(1);
  completeLatest(state);
  await expectReplyArrivalInViewport(page, "audience", "Nearby office workers");
  await page.screenshot({ path: info.outputPath("guided-audience-arrival-viewport.png"), scale: "css" });
  await expect(widget(page, "audience").getByRole("checkbox", { checked: true })).toHaveCount(0);
  // Needs are shown as separate chips.
  await expect(
    widget(page, "audience").getByText("A nourishing lunch within a short break", { exact: true }),
  ).toBeVisible();
  await expect(widget(page, "audience").getByText("Clear daily menus", { exact: true })).toBeVisible();
  await widget(page, "audience").getByRole("checkbox", { name: "Nearby office workers", exact: true }).check();
  await widget(page, "audience").getByRole("checkbox", { name: "Neighborhood families", exact: true }).check();
  await sendChoice(page, "audience");
  await expectRequest(state, 2, "strategy.positioning");
  expect(state.project.context.audienceSegments.filter((item) => item.selected)).toHaveLength(2);
  expect(state.project.context.intake.audienceReviewedAt).not.toBeNull();
  completeLatest(state);
  await expectReplyArrivalInViewport(page, "positioning", "Lunch made easy");
  // Each option shows its statement and what it leads with, without section labels.
  await expect(widget(page, "positioning").getByRole("radio")).toHaveCount(2);
  await expect(
    widget(page, "positioning").getByText(positionings[0]!.payload.statement, { exact: true }),
  ).toBeVisible();
  await expect(widget(page, "positioning").getByText("Seasonal", { exact: true })).toBeVisible();
  // A single choice answers with one click: Send stays off until then, and is never needed.
  await expect(sendButton(page, "positioning")).toBeDisabled();
  await widget(page, "positioning").getByRole("radio", { name: "Lunch made easy", exact: true }).click();
  await expectRequest(state, 3, "strategy.personality");
  expect(state.project.context.positioning).toBe(positionings[0]!.payload.statement);
  expect(state.project.context.intake.positioningReviewedAt).not.toBeNull();
  // Strategy is complete: its three answers fold into one entry in the chat.
  await expect(page.locator('[data-journey-section="strategy"] .e-answer__question').first()).toHaveText("Strategy");
  await expect(page.getByRole("button", { name: `Change answer: ${questions.competitors}`, exact: true })).toBeHidden();
  completeLatest(state);
  await expectReplyArrivalInViewport(page, "personality", "The warm guide");
  await page.screenshot({ path: info.outputPath("guided-personality-arrival-viewport.png"), scale: "css" });
  await expect(widget(page, "personality").getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(widget(page, "personality").getByRole("radio")).toHaveCount(2);
  await expect(widget(page, "personality").getByText(personalities[0]!.toneExample, { exact: false })).toBeVisible();
  await expect(sendButton(page, "personality")).toBeDisabled();
  const transcript = await page.getByRole("log", { name: "Conversation", exact: true }).elementHandle();
  const firstMessage = await userMessage(page, initialPrompt).elementHandle();
  const floatingPanel = await page.getByRole("region", { name: "Strategy composer" }).elementHandle();
  const before = await page.getByRole("textbox", { name: "Message Embel", exact: true }).boundingBox();
  let finishRead!: () => void;
  const heldRead = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  await page.route(
    (url) => url.pathname === `/api/projects/${projectId}/naming`,
    async (route) => {
      if (route.request().method() === "GET") await heldRead;
      await route.fallback();
    },
  );
  try {
    // One click on the personality answers it and moves on to the name.
    await widget(page, "personality").getByRole("radio", { name: "The warm guide", exact: true }).click();
    await expect.poll(() => state.project.context.intake.guidedInterview?.stage).toBe("slogan");
    await expect(page.getByText("Opening naming choices…", { exact: true })).toBeVisible();
    expect(await transcript!.evaluate((node) => node.isConnected)).toBe(true);
    expect(await firstMessage!.evaluate((node) => node.isConnected)).toBe(true);
    await expect(page.getByText("Loading your account naming workspace…", { exact: true })).toHaveCount(0);
  } finally {
    finishRead();
  }
  const namingQuestion = page.getByRole("heading", {
    name: "Which approaches would you like to explore?",
    exact: true,
  });
  await expect(namingQuestion).toBeVisible();
  expect(await transcript!.evaluate((node) => node.isConnected)).toBe(true);
  expect(await firstMessage!.evaluate((node) => node.isConnected)).toBe(true);
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toBeEditable();
  expect(
    await floatingPanel!.evaluate(
      (panel) => panel.isConnected && panel.getAttribute("aria-label") === "Naming composer",
    ),
  ).toBe(true);
  const after = await page.getByRole("textbox", { name: "Message Embel", exact: true }).boundingBox();
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
  // Each approach's check box sits in its own space, clear of the label.
  const overlaps = await page.locator(".naming-approach-options .naming-approach-option").evaluateAll((options) =>
    options.map((option) => {
      const check = getComputedStyle(option, "::before"),
        label = option.querySelector("strong")!.getBoundingClientRect();
      return option.getBoundingClientRect().left + parseFloat(check.left) + parseFloat(check.width) > label.left;
    }),
  );
  expect(overlaps.length).toBeGreaterThan(0);
  expect(overlaps.filter(Boolean)).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("inline-naming-arrival.png"), scale: "css" });

  await expect(page.locator('[data-journey-section="strategy"] details > summary').first()).toContainText("Strategy");
  expect(state.project.context.personality).toEqual(personalities[0]!.profile);
  expect(state.project.context.intake.personalityReviewedAt).not.toBeNull();
  expect(state.project.context.intake.guidedInterview?.answers.map((answer) => answer.stage)).toEqual([
    "competitors",
    "audience",
    "positioning",
    "personality",
  ]);
  await expect(page.locator("fieldset.guided-choices")).toHaveCount(0);
  let finishReopen!: () => void;
  const reopening = new Promise<void>((resolve) => {
    finishReopen = resolve;
  });
  await page.route(
    (url) => url.pathname === `/api/projects/${projectId}/naming`,
    async (route) => {
      if (route.request().method() === "GET") await reopening;
      await route.fallback();
    },
  );
  // Replay a cold visit where all historical Strategy replies arrive first.
  try {
    await page.reload();
    await expect(
      page.getByRole("button", { name: `Change answer: ${questions.personality}`, exact: true, includeHidden: true }),
    ).toBeAttached();
    await expect(userMessage(page, initialPrompt)).toBeVisible();
  } finally {
    finishReopen();
  }
  await expect(namingQuestion).toBeVisible();
  await expect(page.getByRole("button", { name: /View new response/ })).toHaveCount(0);
  // A slow Strategy history must not insert several tall cards above the
  // already positioned Naming question and push that question off screen.
  let finishHistory!: () => void;
  const waitingForHistory = new Promise<void>((resolve) => {
    finishHistory = resolve;
  });
  await page.route(
    (url) => url.pathname === `/api/projects/${projectId}/strategy`,
    async (route) => {
      if (route.request().method() === "GET") await waitingForHistory;
      await route.fallback();
    },
  );
  try {
    await page.reload();
    await expect(userMessage(page, initialPrompt)).toBeVisible();
    await expect(
      page.getByRole("button", { name: `Change answer: ${questions.personality}`, exact: true, includeHidden: true }),
    ).toHaveCount(0);
    await expect(namingQuestion).toHaveCount(0);
  } finally {
    finishHistory();
  }
  await expect(
    page.getByRole("button", { name: `Change answer: ${questions.personality}`, exact: true, includeHidden: true }),
  ).toBeAttached();
  await expect(namingQuestion).toBeVisible();
  await expect(page.getByRole("button", { name: /View new response/ })).toHaveCount(0);
  // Accessible names come from <label>, not an aria-label attribute. Wait for
  // the completed Strategy handoff before measuring the Naming control. The naming
  // questions sit on the reply box, and its Send reads "Continue".
  await expect(questionDock(page).getByRole("group", { name: "Naming approaches", exact: true })).toBeVisible();
  await expectComposerInViewport(page, "Continue");
  await expectNoLegacyClutter(page);
  expect(state.enqueues.map((item) => item.operation)).toEqual([
    "strategy.audience",
    "strategy.positioning",
    "strategy.personality",
  ]);
  expect(state.unhandledWrites).toEqual([]);
  await expect(namingQuestion).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to Naming", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toBeEditable();
  expect(state.project.context.intake.guidedInterview?.answers).toHaveLength(4);
  expect(state.enqueues).toHaveLength(3);
  await page.screenshot({
    path: info.outputPath("guided-interview-continues-to-naming.png"),
    fullPage: true,
    scale: "css",
  });
  // Names arrive in the conversation itself (Voice · Name), never on a separate page.
  const namesUrl = (url: URL) => url.pathname === `/api/projects/${projectId}/naming/feed`;
  const feedWithNames = async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const context = state.project.context,
      revision = state.project.current_revision,
      ids = (n: number) => `dddddddd-1111-4111-8111-${String(n).padStart(12, "0")}`;
    const entries = ["Shelf Life", "Good Measure", "Jar & Journey"].map((value, index) => {
      const candidateId = ids(index + 1);
      return {
        runId: ids(21),
        primaryApproach: "real_words",
        entry: {
          candidate: {
            id: candidateId,
            ownerId: owner,
            projectId,
            value,
            identityKey: nameIdentityKey(value),
            rationale: "Synthetic name for a layout check.",
            contextRevision: revision,
            strategyBasis: namingStrategyBasis(context),
            strategyKey: namingStrategyKey(context),
            createdAt: when,
            origin: {
              kind: "generated",
              version: 2,
              handlerVersion: "naming-brain-v1",
              ownerId: owner,
              projectId,
              candidateId,
              contextRevision: revision,
              value,
              batchId: ids(22),
              jobId: ids(23),
              runId: ids(21),
              sourceArtifactId: ids(index + 31),
              sourceStageKey: "creation",
              stepKey: "prepare",
              provider: "openai",
              billingMode: "openai_api",
              protocol: "openai_agents",
              model: "synthetic-never-call",
              sessionId: `synthetic-session-${index}`,
              turnId: `synthetic-turn-${index}`,
              responseId: null,
              agentId: null,
              requestId: null,
              providerItemId: `synthetic-item-${index}`,
              generatedAt: when,
            },
          },
          retention: {
            ownerId: owner,
            projectId,
            candidateId,
            revision: 0,
            favorite: false,
            saved: false,
            updatedAt: null,
          },
        },
      };
    });
    return json(route, {
      feed: namingGenerationFeedSchema.parse({
        version: 2,
        projectId,
        availability: { status: "unavailable", code: "synthetic_unavailable" },
        run: null,
        entries,
        nextCursor: null,
      }),
    });
  };
  // Names exist only once the naming questions are answered: then Send belongs to the names, not a question.
  state.namingAnswered = true;
  await page.route(namesUrl, feedWithNames);
  await page.reload();
  const namesMessage = page.getByRole("article", { name: "Names", exact: true });
  const namesWork = page.getByRole("region", { name: "Naming exploration", exact: true });
  await expect(namesWork.getByRole("heading", { name: "Which name feels right?", exact: true })).toBeVisible();
  // On desktop the names open in the panel beside the conversation, which can be closed or take the full width;
  // phones keep them in the one column, under the messages, with no panel controls.
  const voiceWork = page.getByRole("region", { name: "Voice work", exact: true });
  await expect(voiceWork.getByRole("region", { name: "Naming exploration", exact: true })).toBeVisible();
  await expect(voiceWork.getByRole("button", { name: "Close the panel", exact: true })).toHaveCount(
    page.viewportSize()!.width >= 1024 ? 1 : 0,
  );
  const nameTiles = namesWork.getByRole("radiogroup", { name: "Names", exact: true }).getByRole("radio");
  await expect(nameTiles).toHaveCount(3);
  await expect(namesMessage.getByText("Here are your first names.", { exact: false })).toBeVisible();
  await expect(page.locator("[data-naming-layout]")).toHaveCount(0);
  await expect(page.getByRole("log", { name: "Conversation", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Change answer: ${questions.personality}`, exact: true, includeHidden: true }),
  ).toBeAttached();
  // As in the design: a click marks a name (the ring alone shows it), and Send in the reply box moves on.
  const continueName = page.getByRole("button", { name: "Continue to Slogan", exact: true });
  await expect(continueName).toHaveCount(0);
  await expect(namesWork.getByRole("button", { name: "Suggest more names", exact: true })).toBeDisabled();
  await expect(namesWork.getByRole("button", { name: "Add your own name", exact: true })).toBeVisible();
  await namesWork.getByRole("radio", { name: "Good Measure", exact: true }).check({ force: true });
  await expect(
    page.getByRole("form", { name: "Reply", exact: true }).getByText("Name: Good Measure", { exact: true }),
  ).toBeVisible();
  await expect(continueName).toBeEnabled();
  await expect(
    page.getByRole("form", { name: "Reply", exact: true }).getByRole("button", { name: "Continue to Slogan" }),
  ).toBeVisible();
  // Name tiles show each name in its own typeface, a preview only: the note under them says so.
  await expect(namesWork.getByText(/^These styles are previews/u)).toBeVisible();
  expect(state.unhandledWrites).toEqual([]);
  await page.screenshot({ path: info.outputPath("guided-interview-names-in-conversation.png"), scale: "css" });
  await page.unroute(namesUrl, feedWithNames);
  state.namingAnswered = false;
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Which approaches would you like to explore?", exact: true }),
  ).toBeVisible();
  // The finished Strategy is one folded entry; its three answers and their Change answer buttons are inside.
  // Just after a reload the entry can be drawn again as its saved replies arrive, so open it until it stays open.
  const changeCompetitors = page.getByRole("button", {
    name: `Change answer: ${questions.competitors}`,
    exact: true,
  });
  await expect(async () => {
    if (!(await changeCompetitors.isVisible()))
      await page.locator('[data-journey-section="strategy"] details > summary').first().click();
    await expect(changeCompetitors).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await changeCompetitors.click();
  await expectRequest(state, 4, "strategy.competitors");
  await expect(page.locator(".project-naming-page")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toBeVisible();
  expect(state.project.context.intake.guidedInterview?.stage).toBe("competitors");
  expect(state.project.context.intake.guidedInterview?.answers).toEqual([]);
  expect(state.project.context.competitorReviewComplete).toBe(false);
  expect(state.project.context.intake.audienceReviewedAt).toBeNull();
  expect(state.project.context.intake.positioningReviewedAt).toBeNull();
  expect(state.project.context.intake.personalityReviewedAt).toBeNull();
  expect(state.project.context.personality).toEqual(personalities[0]!.profile);
  expect(state.jobs.filter((job) => job.state === "succeeded")).toHaveLength(4);
  completeLatest(state);
  await expectSingleWidget(page, "competitors");
  await widget(page, "competitors").getByRole("checkbox", { name: "Table Next Door", exact: true }).uncheck();
  await widget(page, "competitors").getByRole("checkbox", { name: "Everyday Pantry", exact: true }).check();
  await sendChoice(page, "competitors");
  await expectRequest(state, 5, "strategy.audience");
  expect(state.project.context.competitors.filter((item) => item.selected).map((item) => item.id)).toEqual([
    competitors[1]!.id,
  ]);
  expect(state.project.context.intake.audienceReviewedAt).toBeNull();
  expect(state.enqueues.filter((item) => item.operation === "strategy.positioning")).toHaveLength(1);
});

test("guided interview: a clear custom answer saves its interpreted decision and requests only the next stage", async ({
  page,
}) => {
  const state = await fixtures(page, { seeded: true });
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  const answer = "Use the neighborhood cooperative as our only comparison.";
  await page.getByRole("textbox", { name: "Message Embel", exact: true }).fill(answer);
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
  await expectRequest(state, 1, "strategy.reformulate");
  const turn = currentTurn(state);
  expect(turn).toMatchObject({ stage: "competitors", purpose: "message" });
  expect(state.project.context.intake.conversation).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: turn.userMessageId, kind: "user_message", text: answer })]),
  );
  const selected = {
    id: "eeeeeeee-1111-4111-8111-000000000003",
    name: "Neighborhood cooperative",
    relevance: "The user's preferred local comparison.",
    selected: false,
    origin: "user" as const,
    sources: [],
  };
  completeLatest(
    state,
    guidedReplySchema.parse({
      kind: "accepted",
      turnId: turn.id,
      stage: turn.stage,
      message: "Synthetic acceptance: I will use the neighborhood cooperative as your comparison.",
      selection: { stage: "competitors", competitors: [selected] },
      customText: answer,
    }),
  );
  await expectRequest(state, 2, "strategy.audience");
  expect(state.project.context.competitors.filter((item) => item.selected)).toEqual([{ ...selected, selected: true }]);
  expect(state.project.context.intake.guidedInterview?.answers[0]).toMatchObject({
    stage: "competitors",
    turnId: turn.id,
    optionIds: [],
    customText: answer,
  });
  await page.reload();
  // The confirmed answer is folded in the chat: open it to read what was kept.
  const kept = page.locator("details.conversation-folded").first();
  await kept.locator("summary").click();
  await expect(kept).toContainText("Neighborhood cooperative");
  expect(state.enqueues).toHaveLength(2);
  completeLatest(state);
  await expectSingleWidget(page, "audience");
  expect(state.unhandledWrites).toEqual([]);
});

for (const kind of ["answer", "question"] as const)
  test(`guided interview: a clarification ${kind} keeps the current stage and never approves a choice`, async ({
    page,
  }) => {
    const state = await fixtures(page, { seeded: true });
    await openProject(page);
    await expectSingleWidget(page, "competitors");
    await page
      .getByRole("textbox", { name: "Message Embel", exact: true })
      .fill("Why is Table Next Door a useful comparison?");
    await page.getByRole("textbox", { name: "Message Embel", exact: true }).press("Enter");
    await expectRequest(state, 1, "strategy.reformulate");
    const turn = currentTurn(state);
    const message = "Synthetic clarification: its weekday service overlaps with your proposed lunch offer.";
    completeLatest(
      state,
      guidedReplySchema.parse({
        kind,
        turnId: turn.id,
        stage: turn.stage,
        message,
        ...(kind === "question" ? { question: "Should the comparison focus on service or on menu variety?" } : {}),
      }),
    );
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    if (kind === "question")
      await expect(
        page.getByText("Should the comparison focus on service or on menu variety?", { exact: true }),
      ).toBeVisible();
    expect(state.project.context.intake.guidedInterview?.stage).toBe("competitors");
    expect(state.project.context.intake.guidedInterview?.answers).toEqual([]);
    expect(state.project.context.competitorReviewComplete).toBe(false);
    expect(state.project.context.competitors.some((item) => item.selected)).toBe(false);
    await page.reload();
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    expect(state.enqueues).toHaveLength(1);
    await expectComposerInViewport(page, continueTo.competitors);
    await expectSingleWidget(page, "competitors");
    await widget(page, "competitors").getByRole("checkbox", { name: "Table Next Door", exact: true }).check();
    await sendChoice(page, "competitors");
    await expectRequest(state, 2, "strategy.audience");
    expect(state.project.context.intake.guidedInterview?.answers[0]).toMatchObject({
      turnId: "initial-research",
      optionIds: [competitors[0]!.id],
    });
    expect(state.project.context.intake.conversation).toEqual(
      expect.arrayContaining([expect.objectContaining({ text: "Why is Table Next Door a useful comparison?" })]),
    );
    expect(state.unhandledWrites).toEqual([]);
  });

for (const errorCode of ["provider_error", "operator_abandoned_billing_unresolved", "operation_incomplete"])
  test(`guided interview: failed research (${errorCode}) retains the prompt and explicit retry starts a new saved turn`, async ({
    page,
  }) => {
    const state = await fixtures(page);
    state.jobs = [
      strategyJobSchema.parse({
        ...queuedJob("strategy.competitors", 1, 1),
        state: "failed",
        error_code: errorCode,
        finished_at: when,
      }),
    ];
    await openProject(page);
    await expect(userMessage(page, initialPrompt)).toBeVisible();
    await expect(working(page)).toHaveCount(0);
    await expect(page.locator("fieldset.guided-choices")).toHaveCount(0);
    await expect(
      page.getByText("Research could not produce verified suggestions. Your brief is saved.", { exact: true }),
    ).toBeVisible();
    expect(state.enqueues).toHaveLength(0);
    await page.reload();
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    expect(state.enqueues).toHaveLength(0);
    expect(state.project.current_revision).toBe(1);
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expectRequest(state, 1, "strategy.competitors");
    expect(currentTurn(state).id).not.toBe("initial-research");
    expect(state.project.context.intake.guidedInterview?.turns).toHaveLength(2);
    await expect(working(page)).toBeVisible();
    completeLatest(state);
    await expectSingleWidget(page, "competitors");
    expect(state.project.context.description).toBe(initialPrompt);
  });

test("guided interview: cancellation follows the job and never fabricates completed research", async ({ page }) => {
  const state = await fixtures(page);
  state.jobs = [queuedJob("strategy.competitors", 1, 1)];
  await openProject(page);
  await expect(working(page)).toBeVisible();
  await page.getByRole("button", { name: "Stop research", exact: true }).click();
  await expect.poll(() => state.cancels.length).toBe(1);
  await expect(working(page)).toHaveCount(0);
  await expect(userMessage(page, initialPrompt)).toBeVisible();
  await expect(page.getByText(/cancelled/i)).toBeVisible();
  await expect(page.locator("fieldset.guided-choices")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/cancelled/i)).toBeVisible();
  expect(state.enqueues).toHaveLength(0);
  expect(state.project.context.intake.guidedInterview?.answers).toEqual([]);
});

test("guided interview: a failed status check during research keeps progress, says updates are delayed and recovers by itself", async ({
  page,
}) => {
  const state = await fixtures(page);
  state.jobs = [queuedJob("strategy.competitors", 1, 1)];
  // The page shows progress for the open turn before its first status answer. Wait for that answer
  // (the run, read from /generations): a check that fails before it is a failed first load, which
  // rightly shows a message with Try again instead of the quiet note.
  const firstStatus = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `/api/projects/${projectId}/generations` &&
      response.request().method() === "GET" &&
      response.ok(),
  );
  await openProject(page);
  await firstStatus;
  const loading = working(page);
  await expect(loading).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop research", exact: true })).toBeEnabled();
  state.overviewStatus = 503;
  const delayed = page.getByText("Updates are delayed. Still working, and checking again.");
  // A working run is checked every 3 seconds, so the next (failing) check can be that far away.
  await expect(delayed).toBeVisible({ timeout: 10_000 });
  // Stop stays offered through the delay.
  await expect(page.getByRole("button", { name: "Stop research", exact: true })).toBeEnabled();
  // The run never looks ended, and nothing reads as an error.
  await expect(loading).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Research status could not be checked" })).toHaveCount(0);
  expect(state.enqueues).toHaveLength(0);
  const readsBeforeRecovery = state.overviewReads;
  state.overviewStatus = 200;
  // No click: the page keeps checking on its own.
  await expect.poll(() => state.overviewReads, { timeout: 10_000 }).toBeGreaterThan(readsBeforeRecovery);
  await expect(delayed).toHaveCount(0);
  await expect(loading).toBeVisible();
  completeLatest(state);
  await expectReplyArrivalInViewport(page, "competitors", "Table Next Door");
  expect(state.enqueues).toHaveLength(0);
  expect(state.jobs).toHaveLength(1);
});

test("guided interview: an uncertain provider outcome offers status recovery without another request", async ({
  page,
}) => {
  const state = await fixtures(page);
  // Only a request made before the generation engine can be in this state; the overview still lists those.
  state.legacyJobs = [
    strategyJobSchema.parse({
      ...queuedJob("strategy.competitors", 1, 1),
      state: "needs_reconciliation",
      error_code: "provider_outcome_uncertain",
    }),
  ];
  await openProject(page);
  await expect(userMessage(page, initialPrompt)).toBeVisible();
  await expect(working(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Try again|Retry request/, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Check status", exact: true }).click();
  expect(state.enqueues).toHaveLength(0);
  state.legacyJobs = [completedJob(state.legacyJobs[0]!, choiceReply(currentTurn(state, state.legacyJobs[0])))];
  await page.getByRole("button", { name: "Check status", exact: true }).click();
  await expectSingleWidget(page, "competitors");
  expect(state.enqueues).toHaveLength(0);
});

test("guided interview: a verified saved reply clears a lost acknowledgement warning without resending", async ({
  page,
}) => {
  const state = await fixtures(page, { seeded: true });
  let release!: () => void;
  state.enqueueGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  state.queueStatus = 500;
  state.commitBeforeQueueFailure = true;
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  await page.getByRole("textbox", { name: "Message Embel", exact: true }).fill("Why are these useful comparisons?");
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
  await expectRequest(state, 1, "strategy.reformulate");
  const message = "Synthetic clarification: these comparisons address a similar everyday lunch need.";
  state.pendingReply = guidedReplySchema.parse({
    kind: "answer",
    turnId: currentTurn(state).id,
    stage: "competitors",
    message,
  });
  state.overviewStatus = 503;
  release();
  const warning = page.getByRole("alert").filter({ hasText: "The strategy request could not be confirmed." });
  await expect(warning).toBeVisible();
  expect(state.enqueues).toHaveLength(1);
  expect(state.jobs).toHaveLength(2);
  const originalJob = state.jobs.at(-1)!.id;
  // Keep background polling from resolving the warning before the manual
  // recovery click. Both paths still consume the same acknowledged saved job.
  let releaseOverview!: () => void;
  const overviewGate = new Promise<void>((resolve) => {
    releaseOverview = resolve;
  });
  await page.route(`**/api/projects/${projectId}/strategy`, async (route) => {
    if (route.request().method() === "GET") await overviewGate;
    return route.fallback();
  });
  try {
    await warning.getByRole("button", { name: "Check status", exact: true }).click();
    state.overviewStatus = 200;
  } finally {
    releaseOverview();
  }
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(warning).toHaveCount(0);
  expect(state.enqueues).toHaveLength(1);
  expect(state.jobs.at(-1)!.id).toBe(originalJob);
  await page.reload();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(warning).toHaveCount(0);
  expect(state.enqueues).toHaveLength(1);
});

test("guided interview: a selection save conflict retains the decision and blocks the next request", async ({
  page,
}) => {
  const state = await fixtures(page, { seeded: true });
  state.patchStatus = 409;
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  await widget(page, "competitors").getByRole("checkbox", { name: "Table Next Door", exact: true }).check();
  await sendChoice(page, "competitors");
  await expect(page.getByText("A newer version is saved in your account.", { exact: true })).toBeVisible();
  expect(state.patches).toHaveLength(1);
  expect(state.enqueues).toHaveLength(0);
  expect(state.project.current_revision).toBe(1);
  expect(state.patches[0]!.context.intake.guidedInterview?.answers[0]).toMatchObject({
    optionIds: [competitors[0]!.id],
  });
  await expect(userMessage(page, initialPrompt)).toBeVisible();
  await expect(page.getByRole("button", { name: "Load latest version", exact: true })).toBeVisible();
});

test("guided interview: unsent text and a choice survive same-owner focus without saving or admission", async ({
  page,
}) => {
  const state = await fixtures(page, { seeded: true });
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  await widget(page, "competitors").getByRole("checkbox", { name: "Table Next Door", exact: true }).check();
  const text = "A private question I have not sent yet.";
  const draft = page.getByRole("textbox", { name: "Message Embel", exact: true });
  await draft.fill(text);
  await expect(draft).toHaveValue(text);
  await expect(page.getByRole("button", { name: "Send prompt", exact: true })).toBeEnabled();
  expect(
    await page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  ).toBe(true);
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/session"),
    page.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
    }),
  ]);
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toHaveValue(text);
  await expect(
    widget(page, "competitors").getByRole("checkbox", { name: "Table Next Door", exact: true }),
  ).toBeChecked();
  await expect(page.getByRole("button", { name: "Send prompt", exact: true })).toBeEnabled();
  await page.waitForTimeout(1000);
  expect(state.patches).toHaveLength(0);
  expect(state.enqueues).toHaveLength(0);
});

test("guided interview: committed answer with a lost save acknowledgement reconciles into one ensuing request", async ({
  page,
}) => {
  const state = await fixtures(page, { seeded: true });
  state.losePatchAcknowledgement = true;
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  const text = "Why are these useful comparisons for this kitchen?";
  await page.getByRole("textbox", { name: "Message Embel", exact: true }).fill(text);
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retry save", exact: true })).toBeVisible();
  expect(state.project.current_revision).toBe(2);
  expect(state.patches).toHaveLength(1);
  expect(state.enqueues).toHaveLength(0);
  // The page's own recovery: Retry save finds the version that was in fact saved and does not save twice.
  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  await expectRequest(state, 1, "strategy.reformulate");
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Retry save", exact: true })).toHaveCount(0);
  expect(state.enqueues[0]!.expectedRevision).toBe(2);
  expect(state.patches).toHaveLength(1);
  await page.waitForTimeout(1000);
  expect(state.enqueues).toHaveLength(1);
  expect(state.patches).toHaveLength(1);
});

test("guided interview: a rate-limited answer retries exactly and clears acknowledged input", async ({ page }) => {
  const state = await fixtures(page, { seeded: true });
  state.patchStatus = 429;
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  const text = "Why does the first comparison fit our neighborhood?";
  await page.getByRole("textbox", { name: "Message Embel", exact: true }).fill(text);
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retry save", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toHaveValue(text);
  expect(state.patches).toHaveLength(1);
  expect(state.enqueues).toHaveLength(0);
  expect(state.project.current_revision).toBe(1);
  state.patchStatus = 200;
  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  await expectRequest(state, 1, "strategy.reformulate");
  await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toHaveValue("");
  expect(state.patches).toHaveLength(2);
  expect(state.patches[1]).toEqual(state.patches[0]);
  expect(
    await page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  ).toBe(false);
  await page.waitForTimeout(1000);
  expect(state.enqueues).toHaveLength(1);
  expect(state.patches).toHaveLength(2);
});

test("guided interview: a lost queue acknowledgement recovers the existing research without duplicate admission", async ({
  page,
}) => {
  const state = await fixtures(page);
  state.queueStatus = 503;
  state.commitBeforeQueueFailure = true;
  await openHomeAndSend(page);
  await expect.poll(() => state.enqueues.length).toBe(1);
  await expect(page).toHaveURL(`/brands/account/${projectId}?view=strategy`);
  state.queueStatus = 202;
  await expect(working(page)).toBeVisible();
  await page.reload();
  await expect(working(page)).toBeVisible();
  expect(state.creates).toHaveLength(1);
  expect(state.enqueues).toHaveLength(1);
  expect(state.jobs).toHaveLength(1);
  completeLatest(state);
  await expectSingleWidget(page, "competitors");
  expect(state.enqueues).toHaveLength(1);
});

test("guided interview: opening a legacy project keeps its original response and never enrolls it automatically", async ({
  page,
}) => {
  const state = await fixtures(page, { guided: false });
  state.jobs = [completedJob(queuedJob("strategy.reformulate", 1, 1))];
  await openProject(page);
  await expect(userMessage(page, initialPrompt)).toBeVisible();
  await expect(page.getByText("Synthetic saved legacy response.", { exact: true })).toBeVisible();
  expect(state.project.context.intake.guidedInterview).toBeUndefined();
  expect(state.enqueues).toHaveLength(0);
  expect(state.patches).toHaveLength(0);
  await page.reload();
  await expect(page.getByText("Synthetic saved legacy response.", { exact: true })).toBeVisible();
  expect(state.enqueues).toHaveLength(0);
  expect(state.patches).toHaveLength(0);
  await expect(working(page)).toHaveCount(0);
});

for (const mismatch of ["turn", "revision"] as const)
  test(`guided interview: a result with the wrong ${mismatch} cannot become the current decision`, async ({ page }) => {
    const state = await fixtures(page);
    const savedTurn = state.project.context.intake.guidedInterview!.turns[0]!;
    const reply = choiceReply(savedTurn);
    const invalid = {
      ...reply,
      ...(mismatch === "turn" ? { turnId: "unrelated-turn" } : {}),
      message: "Synthetic unrelated result must remain hidden.",
    };
    state.jobs = [completedJob(queuedJob("strategy.competitors", mismatch === "revision" ? 2 : 1, 1), invalid)];
    if (mismatch === "revision")
      // A state only a request from before the generation engine can have.
      state.legacyJobs.unshift(
        strategyJobSchema.parse({
          ...queuedJob("strategy.competitors", 1, 2),
          state: "needs_reconciliation",
          error_code: "provider_outcome_uncertain",
        }),
      );
    await openProject(page);
    await expect(page.getByRole("textbox", { name: "Message Embel", exact: true })).toBeVisible();
    await expect(page.getByText("Synthetic unrelated result must remain hidden.", { exact: true })).toHaveCount(0);
    await expect(page.locator("fieldset.guided-choices")).toHaveCount(0);
    expect(state.enqueues).toHaveLength(0);
    expect(state.patches).toHaveLength(0);
    expect(state.project.context.intake.guidedInterview?.answers).toEqual([]);
  });

test("guided interview: an account change hides a delayed reply and clears the prior owner's message", async ({
  page,
}) => {
  const state = await fixtures(page, { seeded: true });
  await openProject(page);
  await expectSingleWidget(page, "competitors");
  let release!: () => void;
  state.enqueueGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const privateMessage = "Synthetic private message from the previous account.";
  await page.getByRole("textbox", { name: "Message Embel", exact: true }).fill(privateMessage);
  await page.getByRole("button", { name: "Send prompt", exact: true }).click();
  await expect.poll(() => state.enqueues.length).toBe(1);
  await expect(page.getByText(privateMessage, { exact: true })).toBeVisible();
  const turn = currentTurn(state);
  state.pendingReply = guidedReplySchema.parse({
    kind: "answer",
    turnId: turn.id,
    stage: turn.stage,
    message: "Synthetic private delayed assistant answer.",
  });
  state.owner = otherOwner;
  try {
    // Returning to the tab verifies the active account, including an account
    // changed in another tab. Keep the old response pending across this fence.
    await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/session" && response.request().method() === "GET",
      ),
      page.evaluate(() => {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      }),
    ]);
    await expect(page.getByText("This project is not available to this account.", { exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect.poll(() => state.queueReplies).toBe(1);
  await expect(page.getByText("This project is not available to this account.", { exact: true })).toBeVisible();
  await expect(page.getByText(privateMessage, { exact: true })).toHaveCount(0);
  await expect(page.getByText("Synthetic private delayed assistant answer.", { exact: true })).toHaveCount(0);
  await expect(page.getByText(initialPrompt, { exact: true })).toHaveCount(0);
  await expect(page.locator("fieldset.guided-choices")).toHaveCount(0);
  expect(state.enqueues).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem("fluid.local-drafts.v1"))).toBeNull();
});

test.afterEach(async ({ page }, info) => {
  const state = scenarios.get(page);
  if (state) {
    expect(state.externalRequests, "No remote request should be attempted by the synthetic workflow").toEqual([]);
    expect(state.unhandledWrites, "Every browser mutation must use an intercepted fixture route").toEqual([]);
  }
  await captureUiEvidence(page, info);
});

test("guided interview: current brief editing autosaves without rewriting conversation or starting AI", async ({
  page,
}, info) => {
  const state = await fixtures(page, { guided: false });
  state.runtimeUnavailable = true;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openProject(page);
  const trigger = page.getByRole("button", { name: "Edit brief", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Edit current brief", exact: true });
  await expect(dialog).toBeVisible();
  const description = dialog.getByRole("textbox", { name: "Brief description", exact: true });
  await description.fill("A more focused synthetic neighborhood lunch business.");
  await expect(dialog.getByRole("status")).toHaveText("Saved");
  await expect(description).toBeFocused();
  expect(state.project.context.description).toBe("A more focused synthetic neighborhood lunch business.");
  expect(state.patches).toHaveLength(1);
  expect(state.enqueues).toHaveLength(0);
  expect(state.project.context.intake.conversation?.[0]).toMatchObject({ kind: "user_message", text: initialPrompt });
  await page.screenshot({ path: info.outputPath("current-brief-editor-saved.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(userMessage(page, initialPrompt)).toBeVisible();
  await page.reload();
  await trigger.click();
  await expect(dialog.getByRole("textbox", { name: "Brief description", exact: true })).toHaveValue(
    "A more focused synthetic neighborhood lunch business.",
  );
  expect(state.enqueues).toHaveLength(0);
  expect(state.unhandledWrites).toHaveLength(0);
  expect(errors).toEqual([]);
});
