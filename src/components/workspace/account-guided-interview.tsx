"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AccountBriefEditor } from "./account-brief-editor";
import { AiModelPicker } from "./ai-model-picker";
import { BriefFiles } from "@/features/home-inputs/brief-files";
import { useChatAttachments } from "@/features/home-inputs/use-chat-attachments";
import { ProjectNamingWorkspace } from "@/components/naming/project-naming-workspace";
import { Button, Spinner } from "@/components/ui/button";
import { InlineMessage } from "@/components/ui/message";
import { useProjectProgress } from "./project-progress";
import { getNamingReadiness } from "@/domain/project-naming";
import {
  appendGuidedTurn,
  briefChangedSinceStrategy,
  confirmGuidedSelection,
  guidedOpenTurn,
  guidedTurnOperation,
  retryGuidedTurn,
  revisitGuidedStage,
  skipGuidedSlogan,
  type GuidedReply,
  type GuidedStage,
} from "@/domain/guided-interview";
import { competitorSchema, contextSnapshotSchema, type ContextSnapshot } from "@/domain/projects";
import { CompetitorWidgetControls } from "./competitor-widget-controls";
import {
  JOURNEY_SECTION_EVENT,
  journeySectionId,
  journeySectionOfHash,
  useConversationSteps,
} from "@/components/journey/project-header";
import { UPDATES_DELAYED } from "@/domain/generation-words";
import type { JourneyStepId } from "@/domain/journey";
import { accountDraftChanged, type AccountWorkspace, type GuidedInterviewInput } from "./account-draft-memory";
import { strategyAvailabilityMessage, strategyJobActive } from "./account-strategy-client";
import type { VerifiedAccount } from "./account-session";
import {
  COMPETITOR_LIMIT,
  FoldedAnswer,
  FoldedPart,
  GuidedChoices,
  GuidedStrategyReview,
  type StrategyReviewStep,
  selectedOptions,
  stageQuestions,
} from "./guided-interview-widgets";
import { GuidedSlogan, SloganPreview, sloganLine, sloganTyped, type SloganDecision } from "./guided-slogan-widget";
import {
  guidedAllowance,
  guidedMessageContext,
  guidedTimeline,
  guidedTurnResult,
  initialGuidedContext,
  nextGuidedProposal,
  recordGuidedChoice,
  retainedAnswerNames,
  withoutScoreScaleNote,
} from "./guided-interview-client";
import type { ProjectEditorForm } from "./project-editor";
import { guidedActivity, guidedAttempts, guidedTurnAction, guidedTurnStale } from "./guided-turn-coordinator";
import { initialWorkAreaState, projectReach, workAreaReducer, workAreaView, type WorkView } from "./guided-work-view";
import { useStrategyJobs, type RunThinking } from "./use-strategy-jobs";
import type { ReplyRating } from "@/domain/reply-feedback";
import { arrivedJustNow, RevealText, ShimmerText, ThinkingPanel } from "./chat-motion";
import { ReplyActions, useReplyFeedback } from "./reply-actions";
import { Workspace, useWideWorkspace, type WorkspaceMode } from "./workspace-layout";
import { useJourneyPanelRemembered } from "./shell-signals";
import {
  useReplyRegistry,
  useWorkspaceReply,
  WorkspaceReplyBox,
  WorkspaceReplyRegistry,
  stepReplyAction,
  type WorkspaceReplyAction,
} from "./workspace-reply";
import { WorkspaceSlotContext, type WorkspaceStepSummary, type WorkspaceSummaryStep } from "./workspace-slots";
import type { StepReply } from "@/features/logo-creation/model/step-reply";
import "@/styles/conversation.css";

// The Identity steps load when they are first reached, so opening a brand does not download the
// inspiration catalog, the logo tools and the creative direction boards up front.
const stepLoading = () => <Spinner size="md" label="Loading" />;
const InspirationWorkspace = dynamic(
  () => import("@/components/inspiration/inspiration-workspace").then((module) => module.InspirationWorkspace),
  { loading: stepLoading },
);
const InspirationLikeCount = dynamic(() =>
  import("@/components/inspiration/inspiration-like-count").then((module) => module.InspirationLikeCount),
);
const LogoCreationWorkspace = dynamic(
  () => import("@/components/logo-creation/logo-creation-workspace").then((module) => module.LogoCreationWorkspace),
  { loading: stepLoading },
);
const VisualDirectionsPage = dynamic(
  () => import("@/components/visual-directions/visual-directions-page").then((module) => module.VisualDirectionsPage),
  { loading: stepLoading },
);

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const readHash = () => window.location.hash;
const noHash = () => "";
/** A step the conversation takes on its own could not be prepared or saved, for no reason it can name. */
const stepNotSaved = "This step could not be saved. Your conversation is kept. Reload the page to try again.";

/**
 * The project conversation (workspace-layout.tsx): Embel's messages and the folded finished steps, the current
 * question attached to the reply box, and a step's results in a panel beside the conversation. Send in the reply box
 * is the one way forward (decision 2): it confirms the chosen options, starts research or moves to the next step,
 * with exactly the same saved changes and requests the step's own button used to make. A single-choice question
 * answers with its click, through the same confirmation.
 */
export function AccountGuidedInterview({
  account,
  workspace,
  navigation,
  busy,
  saveContext,
  onInputChange,
  storage,
}: {
  account: VerifiedAccount;
  workspace: AccountWorkspace;
  navigation?: ReactNode;
  busy: boolean;
  saveContext: (
    context: ContextSnapshot,
    submittedInput?: Partial<GuidedInterviewInput>,
  ) => Promise<AccountWorkspace | null>;
  onInputChange?: (update: (input: GuidedInterviewInput) => GuidedInterviewInput) => void;
  storage: ComponentProps<typeof ProjectEditorForm>["storage"];
}) {
  const strategy = useStrategyJobs({ account, workspace, blocked: busy, guided: true });
  const feedback = useReplyFeedback(workspace.saved.id);
  const [localInput, setLocalInput] = useState<GuidedInterviewInput>(
    () => workspace.guidedInput ?? { prompt: "", selection: null },
  );
  const {
    prompt,
    selection,
    competitorDraft = { name: "", website: "" },
  } = onInputChange ? (workspace.guidedInput ?? { prompt: "", selection: null }) : localInput;
  const changeInput = onInputChange ?? setLocalInput;
  const setPrompt = (update: string | ((previous: string) => string)) =>
    changeInput((previous) => ({
      ...previous,
      prompt: typeof update === "function" ? update(previous.prompt) : update,
    }));
  const setSelection = (selection: GuidedInterviewInput["selection"]) =>
    changeInput((previous) => ({ ...previous, selection }));
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  // A redirect from an old step page commits its `#journey-…` address with this
  // page's first render; the store reads it again right after that render.
  const hash = useSyncExternalStore(subscribeToHash, readHash, noHash);
  const logoLinked = hash === "#journey-logo";
  // What the person opened and closed in the work area (docs/state-machines.md, J4).
  const [workArea, dispatchWorkArea] = useReducer(workAreaReducer, { logoLinked }, initialWorkAreaState);
  const namingReopened = workArea.namingReopenedFor !== null,
    reopened = workArea.reopened;
  const [namingMessages, setNamingMessages] = useState<HTMLDivElement | null>(null);
  const [namingResults, setNamingResults] = useState<HTMLDivElement | null>(null);
  const closeNaming = useCallback(() => {
    dispatchWorkArea({ type: "confirmed_name" });
  }, []);
  // Choosing a different name after Change name closes the names again.
  if (
    workArea.namingReopenedFor !== null &&
    workArea.namingReopenedFor !== (workspace.saved.context.selectedName ?? "")
  )
    dispatchWorkArea({ type: "saved_name_changed" });
  const lock = useRef(false),
    mounted = useRef(false);
  const [attempts] = useState(guidedAttempts);
  const saved = workspace.saved;
  const context = workspace.pendingGuidedContext ?? saved.context;
  const state = context.intake.guidedInterview;
  const turn = state?.turns.at(-1);
  const jobs = strategy.overview?.jobs ?? [];
  // A status check that fails while a request works is only a delay: the request keeps its progress and Stop,
  // and the chat says so quietly instead of reporting an error (docs/state-machines.md, J8).
  const updatesDelayed = strategy.view.message === "updates_delayed";
  const readError = updatesDelayed ? null : strategy.readError;
  const availability = strategy.readError ? null : strategy.overview?.availability;
  const requestBlocked =
    availability?.status === "unavailable" &&
    (availability.reason === "request_unresolved" || availability.reason === "request_active");
  const bound = turn ? guidedTurnResult(jobs, turn, account.workspaceId, saved.id) : null;
  const reply = bound?.reply ?? null;
  const active = jobs.some(strategyJobActive);
  const dirty = accountDraftChanged(workspace);
  const currentTurn = guidedOpenTurn(state);
  // A message typed on a finished interview is a question or a comment (J4). Its reply is read in the chat and
  // the page never acts on it: no stage reopens, and an answer changes only through its "Change answer".
  const finishedInterview = state?.stage === "complete";
  const operation = currentTurn ? guidedTurnOperation(currentTurn) : null;
  const allowance = operation ? guidedAllowance(availability, operation) : null;
  const runningJob = bound && strategyJobActive(bound.job) ? bound.job : null;
  // "Is a request running?" under each name the page asks it (docs/state-machines.md, J5).
  const chatFiles = useChatAttachments(saved.id);
  const { pending, blocked, turnStarting, embelWorking, researching } = guidedActivity({
    busy,
    working,
    requestStarting: strategy.pending,
    requestActive: active,
    dirty,
    conflict: workspace.conflict,
    savePending: Boolean(workspace.pendingGuidedContext),
    overviewLoaded: Boolean(strategy.overview),
    readFailed: Boolean(strategy.readError),
    currentTurn,
    turnRequested: Boolean(bound),
    turnJobRunning: Boolean(runningJob),
  });
  const choiceTurn =
    state?.stage !== "complete"
      ? [...(state?.turns ?? [])]
          .reverse()
          .find(
            (item) =>
              item.stage === state?.stage &&
              guidedTurnResult(jobs, item, account.workspaceId, saved.id)?.reply?.kind === "choices",
          )
      : null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function persist(next: ContextSnapshot, submittedInput?: Partial<GuidedInterviewInput>) {
    // The parent owns pending saves, conflicts and their acknowledged recovery.
    return saveContext(next, submittedInput);
  }

  const strategyAnswered = (["competitors", "audience", "positioning", "personality"] as const).every((stage) =>
    state?.answers.some((answer) => answer.stage === stage),
  );
  /** One step the conversation takes on its own: prepare the change and save it. A save that is not confirmed
   * is reported by the project page ("Not saved" with Retry save, or the newer-version notice); the step is
   * then free to be tried again once that is settled. A change that cannot be prepared says why here. */
  async function saveStep(key: string, prepare: () => ContextSnapshot) {
    lock.current = true;
    setWorking(true);
    try {
      let next: ContextSnapshot;
      try {
        next = prepare();
      } catch (cause) {
        if (mounted.current) setError(cause instanceof Error ? cause.message : stepNotSaved);
        return;
      }
      if (!(await persist(next))) attempts.saveNotConfirmed(key);
    } catch {
      attempts.saveNotConfirmed(key);
      if (mounted.current) setError(stepNotSaved);
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  // Persisted turns retain their request identity across a lost acknowledgement.
  // An uncertain enqueue retries the exact key; it never creates a replacement job.
  const coordinate = useEffectEvent(async () => {
    // What to do is decided in one place; this runs it, once per attempt (`guidedAttempts`).
    const action = guidedTurnAction({
      mounted: mounted.current,
      locked: lock.current,
      busy,
      requestStarting: strategy.pending,
      requestActive: active,
      dirty,
      conflict: workspace.conflict,
      overviewLoaded: Boolean(strategy.overview),
      readFailed: Boolean(strategy.readError),
      stage: state?.stage ?? null,
      nameSelected: Boolean(saved.context.selectedName),
      sloganTurnExists: Boolean(state?.turns.some((item) => item.stage === "slogan")),
      sloganAllowed: Boolean(guidedAllowance(availability, "strategy.slogan")),
      strategyAnswered,
      savedRevision: saved.current_revision,
      currentTurn,
      bound: bound ? { jobId: bound.job.id, reply: finishedInterview ? null : reply } : null,
      requestAllowed: Boolean(allowance),
    });
    if (!attempts.begin(action)) return;
    if (action.do === "start_slogan")
      return saveStep(action.key, () => {
        const latest = [...(saved.context.intake.conversation ?? [])]
          .reverse()
          .find((event) => event.kind === "user_message");
        return appendGuidedTurn(saved.context, {
          id: crypto.randomUUID(),
          userMessageId: latest?.id ?? null,
          stage: "slogan",
          purpose: "propose",
          inputRevision: saved.current_revision + 1,
        });
      });
    if (action.do === "redirect")
      return saveStep(action.key, () =>
        appendGuidedTurn(revisitGuidedStage(saved.context, action.reply.targetStage), {
          id: crypto.randomUUID(),
          userMessageId: action.turn.userMessageId,
          stage: action.reply.targetStage,
          purpose: action.reply.targetStage === "competitors" ? "research" : "propose",
          inputRevision: saved.current_revision + 1,
        }),
      );
    if (action.do === "finish_clarification")
      return saveStep(action.key, () => ({
        ...saved.context,
        intake: {
          ...saved.context.intake,
          guidedInterview: { ...saved.context.intake.guidedInterview!, stage: "complete" },
        },
      }));
    if (action.do === "accept")
      return saveStep(action.key, () =>
        nextGuidedProposal(
          confirmGuidedSelection(saved.context, {
            turnId: action.turn.id,
            reply: action.reply,
            now: new Date().toISOString(),
          }),
          saved.current_revision + 1,
          action.turn.userMessageId,
        ),
      );
    // The request identity is derived from the project, revision and operation,
    // so a remount or reload resends the same request rather than a new one.
    await strategy.enqueue(guidedTurnOperation(action.turn), saved.current_revision, allowance!);
  });
  useEffect(() => {
    void coordinate();
  }, [
    saved.current_revision,
    state,
    bound,
    reply,
    busy,
    strategy.pending,
    strategy.overview,
    strategy.readError,
    active,
    dirty,
    allowance,
    currentTurn,
  ]);

  async function send() {
    if (lock.current || blocked || !prompt.trim()) return;
    const intendedOperation = state?.turns.length ? "strategy.reformulate" : "strategy.competitors";
    if (!guidedAllowance(availability, intendedOperation)) {
      setError(strategyAvailabilityMessage(availability ?? null));
      return;
    }
    lock.current = true;
    setWorking(true);
    setError(null);
    const text = prompt;
    try {
      const result = await persist(guidedMessageContext(saved.context, text, saved.current_revision + 1), {
        prompt: text,
      });
      if (result && mounted.current) setPrompt((current) => (current === text ? "" : current));
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : "Your message could not be saved. Your prompt is kept.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  // A brief saved before research could start: one deliberate click submits it,
  // exactly as Home would have. The saved turn keeps the request identity.
  async function startResearch() {
    if (lock.current || blocked || state || saved.scope !== "complete_brand") return;
    if (!guidedAllowance(availability, "strategy.competitors")) {
      setError(strategyAvailabilityMessage(availability ?? null));
      return;
    }
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      await persist(initialGuidedContext(saved.context, saved.current_revision + 1));
    } catch (cause) {
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : "Research could not be started. Your brief is saved.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  /** Confirms the chosen options (Send), or the one option a single-choice question was answered with (`chosen`). */
  async function confirm(answer: Extract<GuidedReply, { kind: "choices" }>, chosen?: string[]) {
    if (lock.current || blocked || choiceTurn?.id !== answer.turnId || state?.stage !== answer.stage) return;
    const ids = chosen ?? selectedCompetitors(answer);
    if (answer.stage === "competitors" && ids.length > COMPETITOR_LIMIT) {
      setError(`Choose up to ${COMPETITOR_LIMIT} competitors before continuing.`);
      return;
    }
    const optionIds = ids.filter((id) => answer.options.some((option) => option.id === id));
    const retainedCompetitorIds = answer.stage === "competitors" ? ids.filter((id) => !optionIds.includes(id)) : [];
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      let next = confirmGuidedSelection(saved.context, {
        turnId: answer.turnId,
        reply: answer,
        optionIds,
        retainedCompetitorIds,
        now,
      });
      const chosen = recordGuidedChoice(next, answer, optionIds, now, retainedCompetitorIds);
      next = nextGuidedProposal(chosen.context, saved.current_revision + 1, chosen.messageId);
      const result = await persist(next, { selection: { turnId: answer.turnId, ids } });
      if (result && mounted.current) setSelection(null);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Your selection could not be saved.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  /** Saves the slogan: a suggested line chosen with one click, or the person's own line typed in the reply box.
   * True once the save is confirmed. */
  async function confirmSlogan(answer: Extract<GuidedReply, { kind: "choices" }>, decision: SloganDecision) {
    if (lock.current || blocked || choiceTurn?.id !== answer.turnId || state?.stage !== "slogan") return false;
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      const next = confirmGuidedSelection(saved.context, {
        turnId: answer.turnId,
        reply: answer,
        optionIds: "optionId" in decision ? [decision.optionId] : [],
        ownSlogan: "own" in decision ? decision.own : undefined,
        now,
      });
      return Boolean(await persist(next));
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Your slogan could not be saved.");
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }
  async function skipSlogan(turnId: string) {
    if (lock.current || blocked || state?.stage !== "slogan") return;
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      await persist(skipGuidedSlogan(saved.context, { turnId, now: new Date().toISOString() }));
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Your choice could not be saved.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }
  async function moreSlogans() {
    if (
      lock.current ||
      blocked ||
      requestBlocked ||
      state?.stage !== "slogan" ||
      !guidedAllowance(availability, "strategy.reformulate")
    )
      return;
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      await persist(
        guidedMessageContext(
          saved.context,
          "Suggest a few more slogans, different from these.",
          saved.current_revision + 1,
        ),
      );
    } catch {
      if (mounted.current) setError("More slogans could not be requested. The current ones are kept.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  function selectedCompetitors(answer: Extract<GuidedReply, { kind: "choices" }>) {
    if (selection?.turnId === answer.turnId) return selection.ids;
    if (answer.stage !== "competitors") return [];
    return context.competitors
      .filter((item) => item.selected)
      .map(
        (item) =>
          answer.options.find(
            (option) =>
              option.stage === "competitors" &&
              option.payload.name.trim().toLowerCase() === item.name.trim().toLowerCase(),
          )?.id ?? item.id,
      );
  }
  function retainedOptions(answer: Extract<GuidedReply, { kind: "choices" }>) {
    const names = new Set(
      answer.options
        .flatMap((option) => (option.stage === "competitors" ? [option.label, option.payload.name] : [option.label]))
        .map((name) => name.trim().toLowerCase()),
    );
    const previous = (state?.turns ?? [])
      .filter((turn) => turn.stage === "competitors" && turn.id !== answer.turnId)
      .flatMap((turn) => {
        const prior = guidedTurnResult(jobs, turn, account.workspaceId, saved.id)?.reply;
        return prior?.kind === "choices" ? prior.options.filter((option) => option.stage === "competitors") : [];
      })
      .reverse();
    return context.competitors
      .filter(
        (item) => !names.has(item.name.trim().toLowerCase()) && !answer.options.some((option) => option.id === item.id),
      )
      .map((item) => {
        const original =
          item.origin === "research"
            ? (previous.find((option) => option.id === item.id) ??
              previous.find((option) => option.payload.name.trim().toLowerCase() === item.name.trim().toLowerCase()))
            : undefined;
        return {
          stage: "competitors" as const,
          id: item.id,
          label: item.name,
          payload: item,
          description: original?.description ?? item.relevance,
          recommended: original?.recommended ?? false,
          recommendationReason: original?.recommendationReason ?? null,
        };
      });
  }
  async function addCompetitor(answer: Extract<GuidedReply, { kind: "choices" }>) {
    if (lock.current || blocked || answer.stage !== "competitors") return false;
    const parsed = competitorSchema.safeParse({
      id: crypto.randomUUID(),
      name: competitorDraft.name,
      ...(competitorDraft.website.trim() ? { url: competitorDraft.website.trim() } : {}),
      relevance: "Added by you",
      origin: "user",
      selected: true,
      sources: [],
    });
    if (!parsed.success) {
      setError("Enter a competitor name and, optionally, a complete https:// website without login details.");
      return false;
    }
    const existingNames = [
      ...context.competitors.map((item) => item.name),
      ...answer.options.map((item) => item.label),
    ];
    if (existingNames.some((name) => name.trim().toLowerCase() === parsed.data.name.toLowerCase())) {
      setError("That competitor is already listed. Select the existing entry instead.");
      return false;
    }
    if (context.competitors.length >= 50) {
      setError("This project already has 50 saved competitors. Review the existing list before adding more.");
      return false;
    }
    lock.current = true;
    setWorking(true);
    setError(null);
    const draft = competitorDraft;
    const selected = selectedCompetitors(answer);
    // Research it like the suggested competitors (website, offer, why it competes,
    // sources) in the same save; without research it is saved as entered.
    const research = !requestBlocked && Boolean(guidedAllowance(availability, "strategy.competitors"));
    try {
      const next = research
        ? researchCompetitorsContext(
            answer,
            `Add ${parsed.data.name}${parsed.data.url ? ` (${parsed.data.url})` : ""} to my competitors and research it like the others: its website, what it offers and why it competes with my brand. Keep my existing selections.`,
            parsed.data,
          )
        : contextSnapshotSchema.parse({ ...saved.context, competitors: [...saved.context.competitors, parsed.data] });
      const result = await persist(next, { competitorDraft: draft });
      if (!result || !mounted.current) return false;
      changeInput((previous) => ({
        ...previous,
        competitorDraft:
          JSON.stringify(previous.competitorDraft) === JSON.stringify(draft) ? undefined : previous.competitorDraft,
        selection: research ? null : { turnId: answer.turnId, ids: [...selected, parsed.data.id] },
      }));
      return true;
    } catch {
      if (mounted.current)
        setError(
          "The competitor could not be confirmed as saved. Your entry is kept; check the saved project before retrying.",
        );
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }
  /** A competitor research turn on top of this widget's competitors and current
   * selections (plus one just added, selected), as one saved project change. */
  function researchCompetitorsContext(
    answer: Extract<GuidedReply, { kind: "choices" }>,
    request: string,
    added?: ContextSnapshot["competitors"][number],
  ) {
    const ids = selectedCompetitors(answer),
      rows = new Map(
        saved.context.competitors.map((item) => [
          item.name.trim().toLowerCase(),
          { ...item, selected: ids.includes(item.id) },
        ]),
      );
    for (const option of answer.options)
      if (option.stage === "competitors") {
        const key = option.payload.name.trim().toLowerCase();
        if (!rows.has(key)) rows.set(key, { ...option.payload, selected: ids.includes(option.id) });
        else if (ids.includes(option.id)) rows.set(key, { ...rows.get(key)!, selected: true });
      }
    if (added) rows.set(added.name.trim().toLowerCase(), added);
    const retained = contextSnapshotSchema.parse({ ...saved.context, competitors: [...rows.values()] });
    const next = guidedMessageContext(retained, request, saved.current_revision + 1);
    next.intake.guidedInterview!.turns.at(-1)!.purpose = "research";
    return next;
  }
  async function moreCompetitors(answer: Extract<GuidedReply, { kind: "choices" }>) {
    if (
      lock.current ||
      blocked ||
      requestBlocked ||
      answer.stage !== "competitors" ||
      !guidedAllowance(availability, "strategy.competitors")
    )
      return;
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      const result = await persist(
        researchCompetitorsContext(
          answer,
          "Suggest more relevant competitors, different from the competitors already saved in this project. Keep my existing selections.",
        ),
      );
      if (result && mounted.current) setSelection(null);
    } catch {
      if (mounted.current)
        setError("Additional suggestions could not be requested. Your current competitors and selections are kept.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  async function revisit(stage: GuidedStage, anchor: string | null) {
    if (lock.current || blocked) return;
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      const next = revisitGuidedStage(saved.context, stage);
      const latestMessage = [...(next.intake.conversation ?? [])]
        .reverse()
        .find((event) => event.kind === "user_message");
      await persist(
        appendGuidedTurn(next, {
          id: crypto.randomUUID(),
          userMessageId: latestMessage?.id ?? anchor,
          stage,
          purpose: "propose",
          inputRevision: saved.current_revision + 1,
        }),
      );
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "This answer could not be reopened.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  // The hook says what its own failed request may repeat: nothing after used-up credits or today's limit,
  // where the same request would be refused again.
  const startRepeatable = strategy.view.retry !== null || strategy.view.message === null;
  async function retry() {
    if (lock.current || blocked || requestBlocked || !currentTurn || !startRepeatable) return;
    setError(null);
    if (!bound) {
      if (allowance && strategy.overview && !strategy.readError) {
        attempts.record(`request:${currentTurn.id}`);
        await strategy.enqueue(guidedTurnOperation(currentTurn), saved.current_revision, allowance);
      } else strategy.refresh();
      return;
    }
    if (bound.job.state !== "failed" && bound.job.state !== "cancelled") return;
    lock.current = true;
    setWorking(true);
    try {
      await persist(
        appendGuidedTurn(saved.context, {
          ...currentTurn,
          id: crypto.randomUUID(),
          inputRevision: saved.current_revision + 1,
        }),
      );
    } catch {
      if (mounted.current) setError("The retry could not be saved. Your original prompt is kept.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  // "Try again" under Embel's latest reply: the same turn asked again at the next revision (one credit, like any
  // reply). The earlier reply stays in the conversation; its options, if it had any, are replaced.
  async function tryAgain() {
    if (lock.current || blocked || requestBlocked || !currentTurn || !startRepeatable) return;
    if (bound?.job.state !== "succeeded") return;
    lock.current = true;
    setWorking(true);
    setError(null);
    try {
      await persist(retryGuidedTurn(saved.context, currentTurn, saved.current_revision + 1));
    } catch {
      if (mounted.current) setError("Embel couldn’t be asked again. Your conversation is kept.");
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  const failed = bound && !strategyJobActive(bound.job) && !reply && bound.job.state !== "succeeded";
  const unverified = bound?.job.state === "succeeded" && !reply;
  const stale =
    !(finishedInterview && reply) &&
    guidedTurnStale({
      currentTurn,
      savedRevision: saved.current_revision,
      savePending: Boolean(workspace.pendingGuidedContext),
      reply,
      strategyAnswered,
    });
  const unavailable =
    !turnStarting &&
    !updatesDelayed &&
    !(active && availability?.reason === "request_active") &&
    ((currentTurn && !bound && strategy.overview && !allowance) ||
      (!state &&
        saved.scope === "complete_brand" &&
        strategy.overview &&
        !guidedAllowance(availability, "strategy.competitors")));
  const legacyJobs = [...jobs]
    .filter((job) => job.state === "succeeded" && !job.results.some((result) => result.output.guidance))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const timeline = guidedTimeline(context);
  // Selecting a name keeps this workspace open for screening and changing the
  // selection. Strategy readiness and save guards still protect the handoff.
  const namingReady =
    (state?.stage === "complete" || state?.stage === "slogan") &&
    !dirty &&
    !workspace.conflict &&
    !busy &&
    !workspace.pendingGuidedContext &&
    saved.scope === "complete_brand" &&
    getNamingReadiness(saved.context, saved.scope).ready;
  // "Is Strategy done?" is saved twice: the conversation's stage and the review marks on the brief (J1 in
  // docs/state-machines.md). A brief edit no longer clears the marks (owner decision, November 14, 2026), but a
  // project whose brief was edited before that still has the stage without the marks: past Personality its names
  // are closed with no slogan to wait for. Name the first unconfirmed step so the work area can offer it.
  const strategyReview: StrategyReviewStep | null = (() => {
    if (
      saved.scope !== "complete_brand" ||
      (state?.stage !== "slogan" && state?.stage !== "complete") ||
      context.selectedName ||
      state.turns.some((item) => item.stage === "slogan")
    )
      return null;
    const readiness = getNamingReadiness(saved.context, saved.scope);
    const first = readiness.ready ? undefined : readiness.missing[0];
    return !first ? null : first === "description" || first === "reformulation" ? "brief" : first;
  })();
  // On a cold reopen, let the saved Strategy answers load before the first Naming question.
  const historyChecked = Boolean(strategy.overview || strategy.readError);
  // Logo and Creative direction follow Inspiration, each after the previous step's
  // Send, when the project has already reached it, or when a link points at it.
  const progress = useProjectProgress(),
    projectBase = `/brands/account/${saved.id}`;
  const nextPath = progress?.projectId === saved.id ? progress.nextHref?.split(/[?#]/, 1)[0] : undefined;
  // Which step the work area shows and which parts of the chat exist: one derivation (J4).
  const {
    nameChosen,
    namingOpen,
    reached,
    voiceShown,
    identityShown,
    logoShown,
    directionsShown,
    finished,
    latestView,
    view,
    viewStep,
    brandShown,
    sections,
    barStep,
  } = workAreaView({
    ...workArea,
    stage: state?.stage ?? null,
    completeBrand: saved.scope === "complete_brand",
    namingReady,
    historyChecked,
    nameSelected: Boolean(context.selectedName),
    sloganProposed: Boolean(state?.turns.some((turn) => turn.stage === "slogan")),
    personalityAnswered: Boolean(state?.answers.some((answer) => answer.stage === "personality")),
    voiceTurnInChat: timeline.some(
      (item) => item.kind === "turn" && (item.turn.stage === "personality" || item.turn.stage === "slogan"),
    ),
    projectReach: projectReach(nextPath, projectBase),
    progressChecked: !(progress?.projectId === saved.id && progress.pending),
    hash,
  });
  const brandName = context.selectedName?.trim() || saved.title;
  // A "Change …" button on a folded step disappears once the step reopens; focus then moves to the work panel
  // that now shows the step, instead of falling to the page.
  const focusWorkAfterReopen = useRef(false);
  const reopenStep = (step: WorkView) => {
    focusWorkAfterReopen.current = true;
    dispatchWorkArea({ type: "reopened_step", step });
  };
  // A link to the Logo step opens it even when the project has moved past it. Only an address that just
  // changed counts: the address still says #journey-logo after Send on Logo, and asking again on every
  // render would undo that Continue.
  const [hashSeen, setHashSeen] = useState(hash);
  if (hash !== hashSeen) {
    setHashSeen(hash);
    if (logoLinked) dispatchWorkArea({ type: "logo_link_arrived" });
  }
  useConversationSteps(reached, barStep, sections);

  // The steps the conversation shows report their reply box action, their results and folded summaries here.
  const replyRegistry = useReplyRegistry();
  const [chatSlot, setChatSlot] = useState<HTMLDivElement | null>(null);
  // The question attached to the reply box, for the steps that render theirs with a portal (names, logo types).
  const [questionSlot, setQuestionSlot] = useState<HTMLDivElement | null>(null);
  // The steps that have said whether their results are on screen. A step that has not said yet is still loading.
  const [resultOwners, setResultOwners] = useState<ReadonlyMap<symbol, boolean>>(new Map());
  const [summaries, setSummaries] = useState<Partial<Record<WorkspaceSummaryStep, WorkspaceStepSummary>>>({});
  const setResults = useCallback((owner: symbol, shown: boolean | null) => {
    setResultOwners((previous) => {
      if ((previous.get(owner) ?? null) === shown) return previous;
      const next = new Map(previous);
      if (shown === null) next.delete(owner);
      else next.set(owner, shown);
      return next;
    });
  }, []);
  const setSummary = useCallback((step: WorkspaceSummaryStep, summary: WorkspaceStepSummary | null) => {
    setSummaries((previous) => {
      if (JSON.stringify(previous[step] ?? null) === JSON.stringify(summary)) return previous;
      const next = { ...previous };
      if (summary) next[step] = summary;
      else delete next[step];
      return next;
    });
  }, []);
  // The Logo and Creative direction steps word Embel's message for their state ("I'm drawing six concepts…").
  const [stepMessages, setStepMessages] = useState<Partial<Record<WorkspaceSummaryStep, string>>>({});
  const setMessage = useCallback((step: WorkspaceSummaryStep, text: string | null) => {
    setStepMessages((previous) => {
      if ((previous[step] ?? null) === text) return previous;
      const next = { ...previous };
      if (text === null) delete next[step];
      else next[step] = text;
      return next;
    });
  }, []);
  const slots = useMemo(
    () => ({ chat: chatSlot, question: questionSlot, setResults, setSummary, setMessage }),
    [chatSlot, questionSlot, setResults, setSummary, setMessage],
  );
  // The memory is of the panel beside the conversation, which only exists at 1024 px and up. On a narrower screen
  // there is nothing to hold in place, so a waiting brand shows its conversation and no loading mark of its own.
  const wideWorkspace = useWideWorkspace();
  const panelRemembered = useJourneyPanelRemembered(saved.id) && wideWorkspace;
  const stepResultsShown = [...resultOwners.values()].some(Boolean);
  const stepResultsKnown = resultOwners.size > 0;
  // The names render into their host with a portal; once they are there, the conversation opens its panel for them.
  const namesShown = useHasChildren(namingResults);
  const [likes, setLikes] = useState<number | null>(null);
  // The slogan option whose one-click answer is being saved.
  const [sloganChosen, setSloganChosen] = useState<{ turnId: string; optionId: string } | null>(null);
  // The Logo and Creative direction steps hand their reply box (chips, Send, Stop) to the conversation.
  const [stepReply, setStepReply] = useState<StepReply | null>(null);

  // The project bar's steps open their part of the chat.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusWorkAfterReopen.current) return;
    focusWorkAfterReopen.current = false;
    // The step's results in the panel, or, for a step that asks a question first, the reply box it is attached to.
    const panel = root.current?.querySelector<HTMLElement>("[data-conversation-panel]:not([hidden])");
    (panel ?? root.current?.querySelector<HTMLElement>("[data-conversation-dock]"))?.focus();
  }, [view, reopened, namingReopened]);
  const showSection = useEffectEvent((step: JourneyStepId) => {
    const section = document.getElementById(journeySectionId(step));
    if (!section || !root.current?.contains(section)) return;
    dispatchWorkArea({ type: "section_requested", step, stepOnScreen: viewStep });
    const folded = section.querySelector<HTMLDetailsElement>("details");
    if (folded && step !== viewStep) folded.open = true;
    section.scrollIntoView({ block: "nearest" });
    section.focus({ preventScroll: true });
  });
  useEffect(() => {
    const area = root.current;
    if (!area) return;
    const listener = (event: Event) => {
      const step = (event as CustomEvent<unknown>).detail;
      if (step === "strategy" || step === "voice" || step === "identity") showSection(step);
    };
    area.addEventListener(JOURNEY_SECTION_EVENT, listener);
    return () => area.removeEventListener(JOURNEY_SECTION_EVENT, listener);
  }, []);
  // A `#journey-strategy` or `#journey-voice` link opens that part of the chat once the saved conversation has loaded.
  const linkedSection = useRef<JourneyStepId | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (linkedSection.current === undefined) linkedSection.current = journeySectionOfHash(window.location.hash);
    const step = linkedSection.current;
    if (!step || !historyChecked) return;
    linkedSection.current = null;
    showSection(step);
  }, [historyChecked, voiceShown]);
  // Working on the step on screen again puts the bar back on it.
  if (workArea.sectionViewed && workArea.sectionViewed === viewStep)
    dispatchWorkArea({ type: "viewed_section_on_screen" });

  const stop = runningJob && strategy.view.canStop ? () => void strategy.cancel(runningJob) : undefined;
  const stopping = strategy.view.stopping;
  const thinkingLabel = active
    ? runningJob
      ? runningJob.state === "queued"
        ? "Request queued…"
        : "Thinking…"
      : "A request is in progress…"
    : strategy.pending
      ? currentTurn?.purpose === "research"
        ? "Starting research…"
        : "Starting response…"
      : "Checking research status…";
  const hasComposer = saved.scope === "complete_brand" || Boolean(state);
  const researchFailed = Boolean(failed) && currentTurn?.stage === "competitors" && currentTurn.purpose !== "message";
  const canStartResearch = Boolean(
    strategy.overview && !strategy.readError && guidedAllowance(availability, "strategy.competitors"),
  );

  // ----- The chat -----
  const firstMessage = timeline.find((item) => item.kind === "user");
  // Choosing cards records the labels as your message so the next question can
  // refer to it. The folded answer already shows them, so that echo is not repeated.
  const choiceEchoes = new Set(
    (state?.answers ?? []).flatMap((answer) => {
      const labels = answerLabels(answer);
      return labels.length ? [labels.join("; ")] : [];
    }),
  );
  function replyOf(turnId: string) {
    const answeredTurn = state?.turns.find((item) => item.id === turnId);
    return answeredTurn ? guidedTurnResult(jobs, answeredTurn, account.workspaceId, saved.id)?.reply : null;
  }
  function answerLabels(answer: NonNullable<typeof state>["answers"][number]): string[] {
    const answeredReply = replyOf(answer.turnId);
    if (answeredReply?.kind !== "choices") return [];
    return [
      ...answer.optionIds.map((id) => answeredReply.options.find((option) => option.id === id)?.label),
      ...(answer.stage === "competitors" ? (retainedAnswerNames(answer.customText, context.competitors) ?? []) : []),
    ].filter((label): label is string => Boolean(label));
  }
  const answerFor = (stage: GuidedStage) => state?.answers.find((answer) => answer.stage === stage);
  // The question as Embel asked it, for the Edit buttons of folded answers.
  const questionOf = (stage: GuidedStage) => {
    const answer = answerFor(stage),
      asked = answer ? replyOf(answer.turnId) : null;
    return asked?.kind === "choices" ? asked.question : stageQuestions[stage];
  };
  const answeredTurnIds = new Set(state?.answers.map((answer) => answer.turnId));
  let cut = -1;
  timeline.forEach((item, index) => {
    if (item.kind === "turn" && answeredTurnIds.has(item.turn.id)) cut = index;
  });
  // Only what happened since the last finished answer stays open in the chat; earlier steps are folded.
  const liveItems = timeline.slice(cut + 1).filter((item) => {
    if (item === firstMessage) return false;
    if (item.kind === "user") return !choiceEchoes.has(item.event.text.trim());
    const output = guidedTurnResult(jobs, item.turn, account.workspaceId, saved.id)?.reply;
    if (!output || output.kind === "accepted" || output.kind === "redirect") return false;
    // Options that were replaced by newer ones are not offered again.
    return output.kind !== "choices" || item.turn.id === choiceTurn?.id;
  });

  const editDisabled = Boolean(blocked);
  const turnOf = (stage: GuidedStage) => state?.turns.find((item) => item.id === answerFor(stage)?.turnId);
  const competitorsAnswer = answerFor("competitors"),
    audienceAnswer = answerFor("audience"),
    positioningAnswer = answerFor("positioning"),
    personalityAnswer = answerFor("personality"),
    sloganAnswer = answerFor("slogan");
  const competitorNames = competitorsAnswer
    ? answerLabels(competitorsAnswer).length
      ? answerLabels(competitorsAnswer)
      : context.competitors.filter((item) => item.selected).map((item) => item.name)
    : [];
  // The words of a chosen answer come from the saved requests. Until those are read, a bar holds their place.
  const answersPending = !historyChecked;
  const foldedLabels = (answer: Parameters<typeof answerLabels>[0]) =>
    answersPending ? [{ text: "", pending: true }] : answerLabels(answer).map((text) => ({ text }));
  const strategyFolded = positioningAnswer ? (
    <FoldedAnswer
      label="Strategy"
      answers={
        answersPending
          ? [{ text: "", pending: true }]
          : [...(audienceAnswer ? answerLabels(audienceAnswer) : []), ...answerLabels(positioningAnswer)].map(
              (text) => ({ text }),
            )
      }
    >
      <FoldedPart
        label="Competitors"
        answers={competitorNames}
        editName={`Change answer: ${questionOf("competitors")}`}
        disabled={editDisabled}
        onEdit={() => void revisit("competitors", turnOf("competitors")?.userMessageId ?? null)}
      />
      <FoldedPart
        label="Audience"
        answers={audienceAnswer ? answerLabels(audienceAnswer) : []}
        editName={`Change answer: ${questionOf("audience")}`}
        disabled={editDisabled}
        onEdit={() => void revisit("audience", turnOf("audience")?.userMessageId ?? null)}
      />
      <FoldedPart
        label="Positioning"
        answers={answerLabels(positioningAnswer)}
        editName={`Change answer: ${questionOf("positioning")}`}
        disabled={editDisabled}
        onEdit={() => void revisit("positioning", turnOf("positioning")?.userMessageId ?? null)}
      />
    </FoldedAnswer>
  ) : (
    <>
      {competitorsAnswer && (
        <FoldedAnswer
          label="Competitors"
          answers={[{ text: `${competitorNames.length} kept` }]}
          editName={`Change answer: ${questionOf("competitors")}`}
          onEdit={() => void revisit("competitors", turnOf("competitors")?.userMessageId ?? null)}
          editDisabled={editDisabled}
        >
          <p>{competitorNames.join(", ") || "None kept"}</p>
        </FoldedAnswer>
      )}
      {audienceAnswer && (
        <FoldedAnswer
          label="Audience"
          answers={foldedLabels(audienceAnswer)}
          editName={`Change answer: ${questionOf("audience")}`}
          onEdit={() => void revisit("audience", turnOf("audience")?.userMessageId ?? null)}
          editDisabled={editDisabled}
        />
      )}
    </>
  );
  const nameFolded = nameChosen && !namingReopened;
  const changeName = () => {
    focusWorkAfterReopen.current = true;
    dispatchWorkArea({ type: "chose_to_change_name", selectedName: context.selectedName ?? "" });
  };
  const voiceDone = state?.stage === "complete" && Boolean(sloganAnswer) && nameFolded;
  const voiceFolded = voiceDone ? (
    <FoldedAnswer
      label="Voice"
      answers={[
        ...(personalityAnswer && answersPending ? [{ text: "", pending: true }] : []),
        ...[
          ...(personalityAnswer && !answersPending ? answerLabels(personalityAnswer) : []),
          context.selectedName ?? "",
          ...(sloganAnswer?.customText ? [sloganAnswer.customText] : []),
        ]
          .filter(Boolean)
          .map((text) => ({ text })),
      ]}
    >
      {personalityAnswer && (
        <FoldedPart
          label="Personality"
          answers={answerLabels(personalityAnswer)}
          editName={`Change answer: ${questionOf("personality")}`}
          disabled={editDisabled}
          onEdit={() => void revisit("personality", turnOf("personality")?.userMessageId ?? null)}
        />
      )}
      <FoldedPart
        label="Name"
        answers={[context.selectedName ?? ""]}
        editLabel="Change name"
        disabled={editDisabled}
        onEdit={changeName}
      />
      <FoldedPart
        label="Slogan"
        answers={sloganAnswer?.customText ? [sloganAnswer.customText] : []}
        editName={`Change answer: ${questionOf("slogan")}`}
        disabled={editDisabled}
        onEdit={() => void revisit("slogan", turnOf("slogan")?.userMessageId ?? null)}
      />
    </FoldedAnswer>
  ) : (
    <>
      {personalityAnswer && (
        <FoldedAnswer
          label="Personality"
          answers={foldedLabels(personalityAnswer)}
          editName={`Change answer: ${questionOf("personality")}`}
          onEdit={() => void revisit("personality", turnOf("personality")?.userMessageId ?? null)}
          editDisabled={editDisabled}
        />
      )}
      {nameFolded && (
        <FoldedAnswer
          label="Name"
          answers={[{ text: context.selectedName ?? "" }]}
          editLabel="Change name"
          onEdit={changeName}
          editDisabled={editDisabled}
        />
      )}
    </>
  );
  const thumbnail = (summary?: WorkspaceStepSummary) =>
    summary?.thumbnail ? (
      // A small private preview the step supplies; its size is fixed by the folded entry.
      // eslint-disable-next-line @next/next/no-img-element
      <img className="conversation-folded__thumb" src={summary.thumbnail.src} alt={summary.thumbnail.alt} />
    ) : undefined;
  const identityFolded = identityShown && (
    <>
      {logoShown && view !== "inspiration" && (
        <FoldedAnswer
          label="Inspiration"
          answers={
            likes === null ? [{ text: "Your likes", icon: "heart" }] : [{ text: `${likes} liked`, icon: "heart" }]
          }
          editLabel="Change inspiration"
          onEdit={() => reopenStep("inspiration")}
        />
      )}
      {directionsShown && view !== "logo" && (
        <FoldedAnswer
          label="Logo"
          thumbnail={thumbnail(summaries.logo)}
          answers={[{ text: summaries.logo?.answer ?? "Chosen" }]}
          editLabel="Change logo"
          onEdit={() => reopenStep("logo")}
        />
      )}
      {finished && summaries.directions && (view !== "directions" || brandShown) && (
        <FoldedAnswer
          label="Creative direction"
          thumbnail={thumbnail(summaries.directions)}
          answers={[{ text: summaries.directions.answer }]}
          editLabel="Change direction"
          onEdit={() => reopenStep("directions")}
        />
      )}
    </>
  );

  const userMessage = (text: string, key: string, extra?: ReactNode) => (
    <div key={key} className="e-turn e-turn--user e-turn--settled">
      <div className="e-turn__bubble">
        <p className="e-turn__text">{text}</p>
        {extra}
      </div>
    </div>
  );
  // Owner decision, November 14, 2026: a brief edited after Strategy was confirmed keeps every answer and closes
  // nothing. This notice says so and offers the usual "Change answer" on the first Strategy step. Closing it, or
  // leaving it, changes nothing; it returns only for a later edit.
  const [briefNoticeClosedFor, setBriefNoticeClosedFor] = useState<string | null>(null);
  const briefNotice = saved.scope === "complete_brand" &&
    briefChangedSinceStrategy(context) &&
    briefNoticeClosedFor !== context.description && (
      <InlineMessage
        className="guided-brief-changed"
        title="Your brief changed"
        onDismiss={() => setBriefNoticeClosedFor(context.description)}
        actions={
          <Button
            size="sm"
            icon="rotate-ccw"
            disabled={editDisabled}
            onClick={() => void revisit("competitors", turnOf("competitors")?.userMessageId ?? null)}
          >
            Redo Strategy
          </Button>
        }
      >
        <p>Your Strategy answers are kept. Redoing Strategy uses credits.</p>
      </InlineMessage>
    );
  const briefEditor = (
    <AccountBriefEditor
      workspace={workspace}
      open={workArea.brief !== "closed"}
      onOpen={() => dispatchWorkArea({ type: "opened_brief", fromNaming: Boolean(namingReady) })}
      onClose={() => dispatchWorkArea({ type: "closed_brief" })}
      readOnly={Boolean(pending || workspace.conflict || workspace.pendingDraftSave || workspace.pendingGuidedContext)}
      saveLabel={storage.saveLabel}
      onUpdate={storage.onUpdate}
      navigation={navigation}
    />
  );
  const legacyReplies = legacyJobs.flatMap((job) =>
    job.results.map((result) => (
      <article
        key={`${job.id}-${result.stepKey}`}
        id={`guided-result-${job.id}-${result.stepKey}`}
        className="e-turn e-turn--settled"
        aria-label="Earlier Embel response"
      >
        <div className="e-turn__main">
          <p className="e-turn__text">{result.output.proposal.message}</p>
        </div>
      </article>
    )),
  );
  const liveMessages = liveItems.map((item) => {
    if (item.kind === "user") return userMessage(item.event.text, item.event.id);
    const result = guidedTurnResult(jobs, item.turn, account.workspaceId, saved.id);
    const output = result?.reply;
    if (!output || output.kind === "accepted" || output.kind === "redirect") return null;
    const message = item.turn.stage === "personality" ? withoutScoreScaleNote(output.message) : output.message;
    // Only the latest reply of the open step can be asked again, once nothing else is under way.
    const retryable = item.turn.id === currentTurn?.id && result?.job.state === "succeeded" && !finishedInterview;
    return (
      <EmbelReply
        key={item.turn.id}
        turnId={item.turn.id}
        message={message}
        question={output.kind === "question" ? output.question : null}
        thinking={result ? strategy.thinking?.get(result.job.id) : undefined}
        finishedAt={result?.job.finished_at ?? null}
        rating={feedback.ratings.get(item.turn.id) ?? null}
        onRate={(rating) => void feedback.rate(item.turn.id, rating, feedback.ratings.get(item.turn.id) ?? null)}
        onRetry={retryable ? () => void tryAgain() : undefined}
        retryDisabled={Boolean(blocked || requestBlocked || !startRepeatable)}
      />
    );
  });

  // What Embel is doing for the step that is open, said in the chat; its result appears in the work area.
  const pendingStage = currentTurn && !reply ? currentTurn.stage : null;
  const pendingCopy: Partial<Record<GuidedStage, string>> = {
    competitors: "I’m looking for brands that compete with your idea.",
    audience: `I’m thinking about who ${brandName} should speak to first.`,
    positioning: `I’m working out how ${brandName} could stand apart.`,
    personality: `I’m writing three personalities for ${brandName}.`,
    slogan: `I’m writing a few slogans for ${brandName}.`,
  };
  const status =
    embelWorking &&
    (researching ? (
      <div
        className="e-stack e-stack--sm conversation-progress"
        role="status"
        aria-label="Researching your competitors"
      >
        <p>
          <ShimmerText>{stopping ? "Cancelling research…" : "Researching your competitors…"}</ShimmerText>
        </p>
        <div className="e-progress" data-state={stopping ? "stopping" : "running"} aria-hidden="true">
          <div className="e-progress__track" />
        </div>
        {updatesDelayed && <p className="e-section__hint">{UPDATES_DELAYED}</p>}
      </div>
    ) : (
      <>
        <ThinkingPanel
          live
          label={stopping ? "Stopping…" : thinkingLabel}
          statusLabel={stopping ? "Stopping…" : thinkingLabel === "Thinking…" ? "Embel is thinking" : thinkingLabel}
          startedAt={runningJob && !stopping ? runningJob.created_at : null}
          parts={runningJob && !stopping ? (strategy.thinking?.get(runningJob.id)?.parts ?? null) : null}
        />
        {updatesDelayed && (
          <p className="e-section__hint" role="status">
            {UPDATES_DELAYED}
          </p>
        )}
      </>
    ));
  const problem =
    error || strategy.actionError || readError || failed || unverified || unavailable || stale
      ? (error ??
        strategy.actionError ??
        readError ??
        (stale
          ? "The project changed after this response was requested. Your conversation is kept. Send a new message to continue from the current version."
          : bound?.job.state === "needs_reconciliation"
            ? "This research outcome needs verification before another request can start. Your prompt is saved."
            : requestBlocked
              ? strategyAvailabilityMessage(availability, "project")
              : failed
                ? bound?.job.state === "cancelled"
                  ? researchFailed
                    ? "Research was cancelled. Your brief is saved."
                    : "Research was cancelled. Your prompt is saved."
                  : researchFailed
                    ? "Research could not produce verified suggestions. Your brief is saved."
                    : "Your prompt is saved."
                : unverified
                  ? "This response could not be matched to your question. Your conversation is kept."
                  : strategyAvailabilityMessage(availability ?? null, "project")))
      : null;
  const canRetry =
    Boolean(currentTurn) &&
    !stale &&
    !requestBlocked &&
    startRepeatable &&
    (!bound || bound.job.state === "failed" || bound.job.state === "cancelled");
  const problemMessage = problem && (
    <InlineMessage
      tone="danger"
      className="guided-conversation-error"
      title={
        failed && !error && !strategy.actionError && !readError
          ? researchFailed
            ? "The competitor research didn’t finish"
            : "This response didn’t finish"
          : undefined
      }
      actions={
        <>
          {canRetry && (
            <Button variant="primary" size="sm" icon="rotate-ccw" disabled={blocked} onClick={() => void retry()}>
              {researchFailed ? "Try again" : "Retry request"}
            </Button>
          )}
          {!(researchFailed && canRetry) && (
            <Button variant="quiet" size="sm" disabled={busy || working || strategy.pending} onClick={strategy.refresh}>
              Check status
            </Button>
          )}
        </>
      }
    >
      <p>{problem}</p>
    </InlineMessage>
  );
  const sloganTurn = choiceTurn?.stage === "slogan" ? choiceTurn : null;
  const sloganReply = sloganTurn ? guidedTurnResult(jobs, sloganTurn, account.workspaceId, saved.id)?.reply : null;
  const choiceReply =
    choiceTurn && choiceTurn.stage !== "slogan"
      ? guidedTurnResult(jobs, choiceTurn, account.workspaceId, saved.id)?.reply
      : null;

  const identityCopy: Record<"inspiration" | "logo" | "directions" | "finished", string> = {
    inspiration: `${reopened === "inspiration" ? "" : `Now let’s shape how ${brandName} looks. `}Like the brands you’re drawn to; your likes guide the logo.`,
    logo: stepMessages.logo ?? `Let’s draw the logo for ${brandName}.`,
    directions: stepMessages.directions ?? "Each creative direction uses your chosen logo.",
    finished:
      summaries.logo && summaries.directions
        ? `You chose ${summaries.logo.answer} as your logo and ${summaries.directions.answer} as your direction.`
        : "Your logo and creative direction are chosen.",
  };
  const identityKey =
    view === "directions"
      ? brandShown
        ? "finished"
        : "directions"
      : view === "logo" || view === "inspiration"
        ? view
        : null;
  const identityMessage = identityShown && identityKey && (
    <article className="e-turn e-turn--settled" aria-label="Embel response">
      <div className="e-turn__main">
        <p className="e-turn__text">{identityCopy[identityKey]}</p>
      </div>
    </article>
  );
  const startMessage = !state && saved.scope === "complete_brand" && (
    <article className="e-turn e-turn--settled" aria-label="Start research">
      <div className="e-turn__main">
        <p className="e-turn__text">Next, I’ll find the brands you compete with.</p>
      </div>
    </article>
  );
  const pendingMessage =
    pendingStage &&
    embelWorking &&
    currentTurn?.purpose !== "message" &&
    !liveItems.some((item) => item.kind === "turn" && item.turn.id === currentTurn?.id)
      ? pendingCopy[pendingStage]
      : null;
  const statusMessage = (status || problemMessage || pendingMessage) && (
    <article className="e-turn e-turn--settled" aria-label="Embel status">
      <div className="e-turn__main">
        {pendingMessage && <p className="e-turn__text">{pendingMessage}</p>}
        {status}
        {problemMessage}
      </div>
    </article>
  );

  const chatLog = (
    <>
      {firstMessage?.kind === "user"
        ? userMessage(firstMessage.event.text, firstMessage.event.id, briefEditor)
        : saved.scope !== "complete_brand"
          ? userMessage(saved.context.description, "description", briefEditor)
          : briefEditor}
      <BriefFiles
        projectId={saved.id}
        working={Boolean(embelWorking) || chatFiles.reading}
        refreshKey={chatFiles.revision}
      />
      {briefNotice}
      {legacyReplies}
      <section
        id={journeySectionId("strategy")}
        className="e-stack e-stack--sm conversation-section"
        data-journey-section="strategy"
        aria-label="Strategy"
        tabIndex={-1}
      >
        {strategyFolded}
      </section>
      {voiceShown && (
        <section
          id={journeySectionId("voice")}
          className="e-stack e-stack--sm conversation-section"
          data-journey-section="voice"
          aria-label="Voice"
          tabIndex={-1}
        >
          {voiceFolded}
        </section>
      )}
      {identityShown && (
        <section
          id={journeySectionId("identity")}
          className="e-stack e-stack--sm conversation-section"
          data-journey-section="identity"
          aria-label="Identity"
          tabIndex={-1}
        >
          {identityFolded}
        </section>
      )}
      {startMessage}
      {liveMessages}
      {feedback.problem && (
        <p className="e-section__hint" role="status">
          {feedback.problem}
        </p>
      )}
      {namingOpen && <div ref={setNamingMessages} className="guided-naming-messages" />}
      {identityMessage}
      <div ref={setChatSlot} className="conversation-chat-slot" />
      {statusMessage}
      {storage.actions}
      {storage.resultNavigation}
    </>
  );

  // ----- The question attached to the reply box -----
  // Options appear only once they are ready: while Embel researches or writes, the conversation says so and Stop
  // takes Send's place.
  const choiceQuestion =
    view === "choices" && choiceReply?.kind === "choices" && !embelWorking ? (
      <GuidedChoices
        projectId={saved.id}
        reply={choiceReply}
        selectedIds={selectedCompetitors(choiceReply)}
        additionalControls={
          choiceReply.stage === "competitors" ? (
            <CompetitorWidgetControls
              draft={competitorDraft}
              onDraft={(value) => changeInput((previous) => ({ ...previous, competitorDraft: value }))}
              onAdd={() => addCompetitor(choiceReply)}
              onMore={() => void moreCompetitors(choiceReply)}
              disabled={Boolean(blocked)}
              canGenerate={!requestBlocked && Boolean(guidedAllowance(availability, "strategy.competitors"))}
              generating={active}
            />
          ) : undefined
        }
        retainedOptions={choiceReply.stage === "competitors" ? retainedOptions(choiceReply) : undefined}
        onSelectionChange={(ids) => {
          setSelection({ turnId: choiceReply.turnId, ids });
          // A single-choice question answers with its click, exactly as Send would confirm it.
          if (choiceReply.selectionMode === "single" && ids.length) void confirm(choiceReply, ids);
        }}
        disabled={Boolean(blocked)}
      />
    ) : null;
  const sloganReady = view === "slogan" && sloganReply?.kind === "choices" && sloganTurn && !embelWorking;
  const sloganQuestion =
    sloganReady && sloganReply?.kind === "choices" && sloganTurn ? (
      <GuidedSlogan
        reply={sloganReply}
        chosen={sloganChosen?.turnId === sloganTurn.id ? sloganChosen.optionId : null}
        onChoose={(optionId) => {
          if (lock.current || blocked) return;
          setSloganChosen({ turnId: sloganTurn.id, optionId });
          void confirmSlogan(sloganReply, { optionId }).then((savedSlogan) => {
            if (!savedSlogan && mounted.current) setSloganChosen(null);
          });
        }}
        disabled={Boolean(blocked)}
        onMore={() => void moreSlogans()}
        canMore={!requestBlocked && Boolean(guidedAllowance(availability, "strategy.reformulate"))}
      />
    ) : null;
  const question = choiceQuestion ?? sloganQuestion;

  // ----- What the step shows beside the conversation (under it in question mode and below 1024 px) -----
  const typedSlogan = view === "slogan" ? sloganTyped(prompt) : null;
  const sloganWork = sloganReady ? (
    <SloganPreview brandName={brandName} line={typedSlogan && "own" in typedSlogan ? typedSlogan.own : null} />
  ) : strategyReview && !embelWorking ? (
    <GuidedStrategyReview
      step={strategyReview}
      disabled={Boolean(blocked)}
      onReview={() => {
        if (strategyReview === "brief") dispatchWorkArea({ type: "opened_brief", fromNaming: false });
        else void revisit(strategyReview, turnOf(strategyReview)?.userMessageId ?? null);
      }}
    />
  ) : null;
  const loadingWork = (
    <div className="conversation-slot conversation-loading">
      <Spinner size="md" label="Loading your brand" />
    </div>
  );
  const stepWork =
    view === "naming" ? (
      <div ref={setNamingResults} className="guided-naming-results" />
    ) : view === "slogan" ? (
      sloganWork
    ) : view === "loading" ? (
      // A returning brand whose Identity step is not known yet: the panel is already where it will be.
      loadingWork
    ) : view === "inspiration" ? (
      <InspirationWorkspace projectId={saved.id} variant="workspace" continueHidden onLikes={setLikes} />
    ) : view === "logo" ? (
      <div id="journey-logo" className="conversation-slot" tabIndex={-1}>
        <LogoCreationWorkspace
          projectId={saved.id}
          // Send continues to Creative direction, also from a Logo step reopened from its folded entry.
          onContinue={() => dispatchWorkArea({ type: "continued_to_directions" })}
          reply="external"
          onReplyChange={setStepReply}
        />
      </div>
    ) : view === "directions" ? (
      <div id="journey-directions" className="conversation-slot" tabIndex={-1}>
        <VisualDirectionsPage
          projectId={saved.id}
          variant="conversation"
          presentation={brandShown ? "brand" : "choose"}
          reply="external"
          onReplyChange={setStepReply}
        />
      </div>
    ) : null;
  // Questions sit in one centred column; a step with results opens them in the panel beside the conversation. The
  // names and the logo concepts ask their questions first and open the panel once their results are on screen.
  // Until the saved conversation, the brand's progress and the Logo step's saved concepts have been read, the
  // conversation does not know which of the two it is. It then lays itself out as this browser last saw the brand
  // (docs/layout-stability.md), so a returning brand does not start as one and jump to the other.
  const layoutPending =
    !historyChecked || view === "loading" || ((view === "logo" || view === "naming") && !stepResultsKnown);
  const mode: WorkspaceMode = (
    layoutPending
      ? panelRemembered
      : view === "inspiration" ||
        view === "directions" ||
        (view === "naming" && (namesShown || stepResultsShown)) ||
        (view === "logo" && stepResultsShown)
  )
    ? "panel"
    : "question";
  // A remembered panel that has nothing of its own to show yet holds its place with "Loading your brand".
  const waitingPanel = layoutPending && panelRemembered;
  const work =
    waitingPanel && (view === "choices" || view === "slogan") ? (
      loadingWork
    ) : waitingPanel && view === "naming" && !namesShown ? (
      <>
        {stepWork}
        {loadingWork}
      </>
    ) : (
      stepWork
    );
  // The panel names the step; a finished brand's own heading says "Your brand" beneath it.
  const workTitle =
    view === "naming"
      ? "Names"
      : view === "loading"
        ? "Identity"
        : waitingPanel && (view === "choices" || view === "slogan")
          ? brandName
          : view === "inspiration"
            ? "Inspiration"
            : view === "logo"
              ? "Logo concepts"
              : view === "directions"
                ? brandShown
                  ? "Creative direction"
                  : "Creative directions"
                : undefined;

  // ----- The reply box: Send is the one way forward -----
  const nextStepName: Record<GuidedStage, string> = {
    competitors: "Audience",
    audience: "Positioning",
    positioning: "Voice",
    personality: "Name",
    slogan: "Identity",
  };
  const chipPrefix: Record<GuidedStage, string> = {
    competitors: "Competitors",
    audience: "Audience",
    positioning: "Positioning",
    personality: "Personality",
    slogan: "Slogan",
  };
  const stopControl: WorkspaceReplyAction["working"] = embelWorking
    ? { label: researching ? "Stop research" : "Stop response", onStop: stop, stopping, status: thinkingLabel }
    : undefined;
  const ownAction: WorkspaceReplyAction | null = (() => {
    if (stopControl) return { working: stopControl };
    if (view === "choices" && choiceReply?.kind === "choices") {
      const chosen = selectedOptions(
        choiceReply,
        choiceReply.stage === "competitors" ? retainedOptions(choiceReply) : [],
        selectedCompetitors(choiceReply),
      );
      const prefix = chipPrefix[choiceReply.stage];
      const chips =
        choiceReply.stage === "competitors"
          ? chosen.length === 1
            ? [`${prefix}: ${chosen[0]!.label}`]
            : chosen.length
              ? [`${prefix}: ${chosen.length} chosen`]
              : []
          : chosen.map((option) => `${prefix}: ${option.label}`);
      return {
        chips,
        label: `Continue to ${nextStepName[choiceReply.stage]}`,
        onSend: chosen.length && !blocked ? () => void confirm(choiceReply) : undefined,
      };
    }
    if (view === "slogan" && sloganReply?.kind === "choices" && sloganTurn) {
      const chosenLine = sloganChosen?.turnId === sloganTurn.id ? sloganLine(sloganReply, sloganChosen.optionId) : null;
      // Typed text is the person's own slogan, unless it is a question for Embel; nothing typed skips the slogan.
      return {
        chips: chosenLine ? [`Slogan: ${chosenLine}`] : [],
        placeholder: "Write your own slogan, or ask a question…",
        label: "Skip the slogan",
        textLabel: typedSlogan && "question" in typedSlogan ? undefined : "Use this slogan",
        onSend: !blocked ? () => void skipSlogan(sloganTurn.id) : undefined,
        onSendText: async (text: string) => {
          const typed = sloganTyped(text);
          if (!typed) return false;
          if ("question" in typed) {
            await send();
            return false;
          }
          if ("tooLong" in typed) {
            setError(typed.tooLong);
            return false;
          }
          return confirmSlogan(sloganReply, { own: typed.own });
        },
      };
    }
    if (view === "choices" && !state && saved.scope === "complete_brand")
      return {
        label: "Start research",
        onSend: !blocked && canStartResearch ? () => void startResearch() : undefined,
      };
    if (view === "inspiration") {
      const next = !logoShown
        ? "Continue to Logo"
        : latestView === "directions"
          ? finished
            ? "Back to your brand"
            : "Continue to Creative direction"
          : "Continue to Logo";
      return {
        chips: likes === null ? [] : [`Inspiration: ${likes} liked`],
        label: next,
        onSend: () => dispatchWorkArea({ type: "continued_to_logo" }),
      };
    }
    return null;
  })();
  const stepAction =
    stepReply &&
    ((view === "logo" && stepReply.step === "logo") || (view === "directions" && stepReply.step === "direction"))
      ? stepReplyAction(stepReply)
      : null;
  const action = replyRegistry.action ?? stepAction ?? ownAction ?? replyRegistry.fallback;
  // While the names are open, typed text is naming guidance, sent only through the naming step's own handler.
  const namingText = namingOpen && !action?.onSendText;
  // The project page has no Saved indicator any more: a save that is under way or did not go through shows here.
  // "Saved" is never said (docs/state-machines.md, J3).
  const saveNotice =
    storage.saveLabel && storage.saveLabel !== "Saved" ? <span role="status">{storage.saveLabel}</span> : undefined;
  const replyBox = (
    <section className="conversation-reply" aria-label={namingOpen ? "Naming composer" : "Strategy composer"}>
      <WorkspaceReplyBox
        value={prompt}
        onChange={setPrompt}
        onSendText={() => void send()}
        action={action}
        label="Message Embel"
        placeholder={
          identityShown
            ? // Only a step that takes typed text can change something; otherwise the text is a question to Embel.
              action?.onSendText || action?.textHeld !== undefined
              ? "Describe a change, or press Send to continue…"
              : "Ask a question, or press Send to continue…"
            : "Reply in your own words, or ask a question…"
        }
        readOnly={namingText || pending}
        textDisabled={namingOpen ? namingText : Boolean(blocked)}
        notice={saveNotice}
        attach={chatFiles}
        // The Logo and Creative direction steps draw images, which the choice of model does not change.
        model={stepAction ? undefined : <AiModelPicker account={account} />}
      />
    </section>
  );

  return (
    <div ref={root} className="guided-interview" data-composer={hasComposer ? "workspace" : undefined}>
      <h1 className="e-sr" translate="no">
        {brandName}
      </h1>
      <WorkspaceSlotContext.Provider value={slots}>
        <WorkspaceReplyRegistry.Provider value={replyRegistry.register}>
          <Workspace
            log={chatLog}
            reply={hasComposer ? replyBox : null}
            question={question}
            questionHost={setQuestionSlot}
            work={work}
            workLabel={`${viewStep === "identity" ? "Identity" : viewStep === "voice" ? "Voice" : "Strategy"} work`}
            workTitle={workTitle}
            mode={mode}
            // The names' host stays out of sight until the names are in it.
            inlineWork={view !== "naming" && !(layoutPending && view === "logo")}
            pending={layoutPending}
            panelKey={`${view}:${reopened ?? ""}`}
            status={action?.working ? (action.working.status ?? "Embel is working…") : null}
          />
          {finished && view === "directions" && <FinishedBrandReply href={`${projectBase}/logo/deliverables`} />}
          {identityShown && likes === null && view !== "inspiration" && (
            <InspirationLikeCount account={account} projectId={saved.id} onCount={setLikes} />
          )}
          {namingOpen && (
            <ProjectNamingWorkspace
              projectId={saved.id}
              inline={{
                messages: namingMessages,
                results: namingResults,
                question: questionSlot,
                composer: null,
                reply: "workspace",
                onQuestion: ignoreNamingQuestion,
                onCanvas: ignoreNamingCanvas,
                // No overlay host: name details open as a modal dialog over the whole window.
                overlay: undefined,
                onNameConfirmed: closeNaming,
              }}
            />
          )}
        </WorkspaceReplyRegistry.Provider>
      </WorkspaceSlotContext.Provider>
    </div>
  );
}

// The conversation's reply box serves every naming question; the names open in the panel beside the conversation.
const ignoreNamingQuestion = () => undefined;

const noSubscription = () => () => undefined;
/** Whether an element holds any element, followed as children come and go (a portal filling a host). */
function useHasChildren(host: HTMLElement | null) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!host || typeof MutationObserver === "undefined") return noSubscription();
      const observer = new MutationObserver(onChange);
      observer.observe(host, { childList: true });
      return () => observer.disconnect();
    },
    [host],
  );
  return useSyncExternalStore(
    host ? subscribe : noSubscription,
    () => Boolean(host && host.childElementCount > 0),
    () => false,
  );
}
const ignoreNamingCanvas = () => undefined;

/** A finished brand's Send goes to Assets, unless the step on screen offers its own. */
/** One of Embel's replies in the chat: its thinking (folded), its text, revealed word by word when it has just
 * arrived, and the actions under it (docs/chat-feedback.md). */
function EmbelReply({
  turnId,
  message,
  question,
  thinking,
  finishedAt,
  rating,
  onRate,
  onRetry,
  retryDisabled,
}: {
  turnId: string;
  message: string;
  question: string | null;
  thinking: RunThinking | undefined;
  finishedAt: string | null;
  rating: ReplyRating | null;
  onRate: (rating: ReplyRating | null) => void;
  onRetry?: () => void;
  retryDisabled: boolean;
}) {
  // Decided once, when the reply first shows: a reply that is already there when the page opens shows at once.
  const [reveal] = useState(() => arrivedJustNow(finishedAt));
  return (
    <article id={`guided-turn-${turnId}`} tabIndex={-1} className="e-turn e-turn--settled" aria-label="Embel response">
      <div className="e-turn__main">
        {thinking?.parts && <ThinkingPanel live={false} parts={thinking.parts} seconds={thinking.seconds} />}
        <p className="e-turn__text">
          <RevealText text={message} animate={reveal} />
        </p>
        {question && (
          <p className="e-turn__text e-strong">
            <RevealText text={question} animate={reveal} />
          </p>
        )}
        <ReplyActions
          text={question ? `${message}\n\n${question}` : message}
          rating={rating}
          onRate={onRate}
          onRetry={onRetry}
          retryDisabled={retryDisabled}
        />
      </div>
    </article>
  );
}

function FinishedBrandReply({ href }: { href: string }) {
  const router = useRouter();
  useWorkspaceReply({ label: "Continue to Assets", onSend: () => router.push(href) }, { fallback: true });
  return null;
}
