"use client";

import { billingSummaryResponseSchema, type BillingSummary } from "@/domain/billing";
import { accountRequest, AccountRequestError } from "@/components/workspace/account-api";
import { useAccountSession } from "@/components/workspace/account-session";

/** The workspace the browser acts in, as the signed-in session knows it. The name and the person's role are null
 * while the session's list of workspaces doesn't hold it yet. */
export type SessionWorkspace = { id: string; name: string | null; role: "owner" | "member" | null };

/** After a move to a smaller plan nobody is removed, but nobody new can join until the workspace fits its plan
 * (docs/workspaces.md, "Calls made in the plan"). The sentence that says so, or null while it fits. */
export function overMemberLimitText(workspace: { memberCount: number; maxMembers: number }): string | null {
  if (workspace.memberCount <= workspace.maxMembers) return null;
  return "This workspace has more people than its plan allows. Nobody is removed, but nobody new can join until it fits its plan.";
}

/** The workspace the browser acts in (the session's `workspaceId`), or null while nobody is verified. */
export function useSessionWorkspace(): SessionWorkspace | null {
  const { session, workspaces } = useAccountSession();
  if (session.status !== "ready") return null;
  const current = (workspaces ?? []).find((workspace) => workspace.id === session.workspaceId);
  return { id: session.workspaceId, name: current?.name ?? null, role: current?.role ?? null };
}

/** Reads the billing summary of a workspace: the given one, else the one the browser acts in. An answer about
 * another workspace than the one asked about (the browser moved on meanwhile) is refused, never shown. */
export async function readBillingSummary(signal: AbortSignal, workspaceId?: string): Promise<BillingSummary> {
  const { billing } = await accountRequest("/api/billing", billingSummaryResponseSchema, {
    signal,
    ...(workspaceId ? { workspaceId } : {}),
  });
  if (workspaceId && billing.workspace && billing.workspace.id.toLowerCase() !== workspaceId.toLowerCase())
    throw new AccountRequestError(409);
  return billing;
}
