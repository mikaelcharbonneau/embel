"use client";

import { useEffect, useState } from "react";
import { createAccountIdentityClient } from "@/components/identity/account-identity-client";
import { createAccountLogoClient } from "@/components/identity/account-logo-client";
import type { JourneyEvidence } from "@/domain/journey";
import type { AccountProject } from "@/domain/project-api";
import { AccountRequestError } from "./account-api";
import { useAccountSession, type VerifiedAccount } from "./account-session";
import { readProjectJourneyEvidence } from "./project-continuation";

/** What the open project's saved logo and direction work shows, read with the same code as its project card,
 * so the journey bar and the cards give `journeyProgress` the same facts. Null while unknown. */
export function useProjectNextStep(account: VerifiedAccount, project: AccountProject | null): JourneyEvidence | null {
  return useProjectNextStepRead(account, project).evidence;
}

/** The same, with `pending`: true until the first read of this project has ended, well or badly. A page that
 * would otherwise show a guess (the earliest step) can wait for it; a later read, after a save, is not waited on. */
export function useProjectNextStepRead(
  account: VerifiedAccount,
  project: AccountProject | null,
): { evidence: JourneyEvidence | null; pending: boolean } {
  const { isCurrent, expire } = useAccountSession();
  const [state, setState] = useState<{ key: string; evidence: JourneyEvidence } | null>(null);
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const { userId, workspaceId, generation } = account;
  const projectKey = project ? `${userId}:${workspaceId}:${generation}:${project.id}` : null;
  const key = project ? `${userId}:${workspaceId}:${generation}:${project.id}:${project.current_revision}` : null;

  useEffect(() => {
    if (!project || !key) return;
    const captured: VerifiedAccount = { status: "ready", userId, workspaceId, generation };
    const controller = new AbortController();
    const clients = {
      logo: createAccountLogoClient(captured, project.id, isCurrent, expire),
      identity: createAccountIdentityClient(captured, project.id, isCurrent, expire),
    };
    let cancelled = false;
    const deadline = setTimeout(() => controller.abort(), 15_000);
    readProjectJourneyEvidence(project, clients, controller.signal)
      .then((evidence) => {
        if (!controller.signal.aborted && isCurrent(captured)) setState({ key, evidence });
      })
      .catch((error) => {
        if (error instanceof AccountRequestError && error.status === 401 && isCurrent(captured)) expire(captured);
      })
      .finally(() => {
        clearTimeout(deadline);
        // Ended by its own deadline or by an answer; a read cancelled because the page moved on settles nothing.
        if (!cancelled) setSettledFor(projectKey);
      });
    return () => {
      cancelled = true;
      clearTimeout(deadline);
      controller.abort();
      clients.logo?.dispose();
      clients.identity?.dispose();
    };
  }, [expire, generation, isCurrent, key, project, projectKey, userId, workspaceId]);

  return {
    evidence: state?.key === key ? state.evidence : null,
    pending: projectKey !== null && settledFor !== projectKey,
  };
}
