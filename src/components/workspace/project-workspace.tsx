"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { z } from "zod";
import { accountProjectResponseSchema } from "@/domain/project-api";
import { contextDisplayName } from "@/domain/projects";
import {
  getProjectHandoff,
  projectEvidenceStatus,
  projectStrategyHref,
  type ProjectStageEvidence,
} from "@/domain/project-handoff";
import { AccountRequestError } from "./account-api";
import { boundedAccountRequest } from "./bounded-account-request";
import { useAccountSession, type VerifiedAccount } from "./account-session";
import { ProjectAccountState, ProjectOpening, ProjectPageErrorContext } from "./project-page-state";
import { Button } from "@/components/ui/button";
import { InlineMessage } from "@/components/ui/message";
import { reconcileAccountWorkspace } from "./account-draft-memory";
import { useProjectNextStepRead } from "./use-project-next-step";
import { journeyPanelUnavailable, rememberBrandEntry } from "./shell-signals";
import { ProjectProgressContext, type ProjectProgress } from "./project-progress";
import { ConversationStepContext, useProjectHeader, type ConversationSteps } from "@/components/journey/project-header";
import { journeyProgress, projectJourney, type JourneyStepView } from "@/domain/journey";
import { WorkspaceNoticeContext } from "./workspace-layout";

type Stage = "strategy" | "naming" | "identity" | "files";
type EvidenceReporter = (value: ProjectStageEvidence) => void;
const LogoEvidenceContext = createContext<EvidenceReporter | null>(null);

function useProjectEvidence(value: ProjectStageEvidence | null, report: EvidenceReporter | null) {
  const ownerId = value?.ownerId,
    projectId = value?.projectId,
    projectRevision = value?.projectRevision,
    approved = value?.approved,
    needsReview = value?.needsReview;
  useEffect(() => {
    if (!ownerId || !projectId || !projectRevision) return;
    report?.({ ownerId, projectId, projectRevision, approved: Boolean(approved), needsReview: Boolean(needsReview) });
    // Leaving a verified surface cannot keep asserting approval. Known stale
    // work stays visible until a later verified snapshot clears that evidence.
    return () => report?.({ ownerId, projectId, projectRevision, approved: false, needsReview: Boolean(needsReview) });
  }, [report, ownerId, projectId, projectRevision, approved, needsReview]);
}
export function useProjectLogoEvidence(value: ProjectStageEvidence | null) {
  useProjectEvidence(value, useContext(LogoEvidenceContext));
}
function projectRoute(projectId: string, pathname: string) {
  const inspiration = pathname.endsWith("/inspiration"),
    brandBoard = pathname === `/brands/account/${projectId}/brand-board`;
  const stage: Stage = pathname.endsWith("/deliverables")
    ? "files"
    : pathname.endsWith("/naming")
      ? "naming"
      : /\/identity|\/logo|\/inspiration|\/brand-board/.test(pathname)
        ? "identity"
        : "strategy";
  return { inspiration, brandBoard, stage };
}

export function AccountProjectWorkspaceShell({ projectId, children }: { projectId: string; children: ReactNode }) {
  const { session } = useAccountSession();
  const pathname = usePathname();
  if (!z.uuid().safeParse(projectId).success)
    return (
      <div className="page">
        <h1>Project not found</h1>
        <Link href="/brands">Back to Projects</Link>
      </div>
    );
  if (session.status !== "ready") {
    const { stage } = projectRoute(projectId, pathname);
    // While the account is checked, a neutral frame: never the signed-out notice a returning person would read as
    // "sign in again" (D-055). Once the check answers, the account notice.
    return (
      <section className={`project-workspace project-stage-${stage}`}>
        <div className="project-workspace-content">
          <div className="project-access-state">
            {session.status === "checking" ? <ProjectOpening /> : <ProjectAccountState />}
          </div>
        </div>
      </section>
    );
  }
  return (
    <OwnedProjectShell
      key={`${session.userId}:${session.generation}:${projectId}`}
      projectId={projectId}
      account={session}
    >
      {children}
    </OwnedProjectShell>
  );
}

const empty = () => null;
function OwnedProjectShell({
  projectId,
  account,
  children,
}: {
  projectId: string;
  account: VerifiedAccount;
  children: ReactNode;
}) {
  const { drafts, isCurrent, expire, followWorkspace } = useAccountSession();
  const pathname = usePathname();
  const workspace = useSyncExternalStore(drafts.subscribe, () => drafts.get(projectId), empty);
  const [error, setError] = useState<string | null>(null);
  // The page below shows its own "We couldn’t open this brand" card; the strip then stays out of the way.
  const [pageError, setPageError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [logoEvidence, setLogoEvidence] = useState<ProjectStageEvidence | null>(null);
  const [conversation, setConversation] = useState<ConversationSteps | null>(null);
  const [noticesHosted, setNoticesHosted] = useState(false);
  const reportLogo = useCallback(
    (value: ProjectStageEvidence) => {
      if (!isCurrent(account) || value.ownerId !== account.workspaceId || value.projectId !== projectId) return;
      setLogoEvidence((previous) => (sameEvidence(previous, value) ? previous : value));
    },
    [account, projectId, isCurrent],
  );
  useEffect(() => {
    const controller = new AbortController();
    void boundedAccountRequest(`/api/projects/${projectId}`, accountProjectResponseSchema, {
      signal: controller.signal,
    })
      .then(({ project }) => {
        if (controller.signal.aborted || !isCurrent(account)) return;
        // A brand of another of the person's workspaces: the tab moves there and this page reads it again.
        if (project.id === projectId && followWorkspace(project.owner_id)) return;
        if (project.owner_id !== account.workspaceId || project.id !== projectId) {
          expire(account);
          return;
        }
        drafts.set(reconcileAccountWorkspace(drafts.get(projectId), project, account.generation));
        setError(null);
      })
      .catch((error) => {
        if (!isCurrent(account) || controller.signal.aborted) return;
        if (error instanceof AccountRequestError && error.status === 401) expire(account);
        // A brand that doesn't exist shows its own page error below; a notice strip above it would say it twice (D-030).
        else if (error instanceof AccountRequestError && error.status === 404) setError(null);
        else setError("We couldn’t check this brand’s latest save. Your work is kept.");
      });
    return () => controller.abort();
  }, [account, projectId, pathname, attempt, drafts, isCurrent, expire, followWorkspace]);
  const live = isCurrent(account);
  const current =
    live &&
    workspace?.ownerId === account.workspaceId &&
    workspace.generation === account.generation &&
    workspace.saved.id === projectId
      ? workspace
      : null;
  const project = current?.saved ?? null;
  const { evidence, pending: evidencePending } = useProjectNextStepRead(account, project);
  // A brand that cannot be opened has no panel for the sidebar to wait for. And once the brand kit is on screen, this
  // browser knows where the brand's own address leads (docs/layout-stability.md).
  useEffect(() => {
    if (pageError) journeyPanelUnavailable();
  }, [pageError, pathname]);
  const loadedId = project?.id;
  useEffect(() => {
    if (loadedId && /\/logo\/deliverables(?:\/|$)/u.test(pathname)) rememberBrandEntry(loadedId, pathname);
  }, [loadedId, pathname]);
  // One answer for the tab title, the notices and the pages below (docs/state-machines.md, J2). The title follows the
  // conversation's answer the moment it is given, before its save is confirmed.
  const journey = project
    ? journeyProgress({
        project: { ...project, context: current?.pendingGuidedContext ?? project.context },
        evidence,
      })
    : null;
  const nextHref = journey?.next?.href ?? null;
  useProjectHeader(
    project
      ? {
          projectId,
          projectName: contextDisplayName(project.context) || project.title,
          steps: conversationJourney(
            projectJourney({ projectId, pathname, progress: journey, shown: conversation?.reached ?? null }),
            conversation,
          ),
        }
      : null,
  );
  if (!live) return null;
  const { inspiration, brandBoard, stage } = projectRoute(projectId, pathname);
  const handoff = project && getProjectHandoff(project);
  const logoStatus = projectEvidenceStatus(logoEvidence, project?.current_revision);
  const progress: ProjectProgress | null = project ? { projectId, nextHref, pending: evidencePending } : null;
  const notices = (
    <>
      {error && !pageError && (
        <InlineMessage
          tone="danger"
          actions={
            <Button size="sm" icon="refresh" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          }
        >
          {error}
        </InlineMessage>
      )}
      {current?.conflict && (
        <div className="project-read-notice" role="alert">
          A newer project version is saved. Your edits are kept in this tab.{" "}
          <Link className="text-link" href={projectStrategyHref(projectId)}>
            Resolve in Strategy
          </Link>
        </div>
      )}
      {!inspiration && !brandBoard && handoff?.savedName && !handoff.strategyReady && (
        <div className="project-read-notice" role="status">
          Strategy needs review. Your saved name, {handoff.savedName}, is kept for review against the updated context.{" "}
          <Link className="text-link" href={handoff.next.href}>
            Continue Strategy review
          </Link>
        </div>
      )}
      {(logoStatus === "needs_review" || logoStatus === "recheck") && (
        <div className="project-read-notice" role="status">
          {logoStatus === "needs_review"
            ? "Logo needs review. Earlier work is kept."
            : "Check Logo against the current project version. Earlier work is kept."}{" "}
          <Link className="text-link" href={`/brands/account/${projectId}/logo`}>
            Review Logo
          </Link>
        </div>
      )}
    </>
  );
  return (
    <ProjectProgressContext.Provider value={progress}>
      <ConversationStepContext.Provider value={setConversation}>
        <LogoEvidenceContext.Provider value={reportLogo}>
          <WorkspaceNoticeContext.Provider value={{ notices, host: setNoticesHosted }}>
            <section className={`project-workspace project-stage-${stage}`}>
              {/* Inside the side-chat Workspace the notices sit at the top of the work area instead. */}
              {!noticesHosted && notices}
              <div className="project-workspace-content">
                <ProjectPageErrorContext.Provider value={setPageError}>{children}</ProjectPageErrorContext.Provider>
              </div>
            </section>
          </WorkspaceNoticeContext.Provider>
        </LogoEvidenceContext.Provider>
      </ConversationStepContext.Provider>
    </ProjectProgressContext.Provider>
  );
}

/** While the conversation is open, the step on screen is the current one (the tab names it); the other steps it
 * holds keep their done or upcoming state. */
function conversationJourney(steps: JourneyStepView[], conversation: ConversationSteps | null): JourneyStepView[] {
  if (!conversation) return steps;
  return steps.map((step) =>
    conversation.sections.includes(step.id)
      ? {
          ...step,
          status:
            step.id === conversation.viewed
              ? "current"
              : step.status === "current"
                ? step.complete
                  ? "done"
                  : "upcoming"
                : step.status,
        }
      : step,
  );
}

function sameEvidence(previous: ProjectStageEvidence | null, value: ProjectStageEvidence) {
  return (
    previous?.projectRevision === value.projectRevision &&
    previous.approved === value.approved &&
    Boolean(previous.needsReview) === Boolean(value.needsReview)
  );
}
