"use client";

import { billingSummaryResponseSchema, type BillingSummary } from "@/domain/billing";
import { accountRequest, AccountRequestError } from "@/components/workspace/account-api";
import type { VerifiedAccount } from "@/components/workspace/account-session";

/** The workspace the browser acts in, as the signed-in session knows it. */
export type SessionWorkspace = { id: string; name: string | null; role: "owner" | "member" | null };

/**
 * The workspace the browser acts in. Until part 3's session (with `workspaceId` and `workspaces`) is merged,
 * every person works in their first workspace, whose id is their account's id, and its name is not known here.
 */
export function sessionWorkspace(account: VerifiedAccount): SessionWorkspace {
  return { id: account.userId, name: null, role: null };
}

/** Reads the billing summary of a workspace: the given one, else the one the browser acts in. An answer about
 * another workspace than the one asked about (the browser moved on meanwhile) is refused, never shown. */
export async function readBillingSummary(signal: AbortSignal, workspaceId?: string): Promise<BillingSummary> {
  const { billing } = await accountRequest("/api/billing", billingSummaryResponseSchema, { signal });
  if (workspaceId && billing.workspace && billing.workspace.id.toLowerCase() !== workspaceId.toLowerCase())
    throw new AccountRequestError(409);
  return billing;
}
