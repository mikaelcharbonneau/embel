import { workspaceDeletionResponseSchema, workspaceResponseSchema, type WorkspaceSummary } from "@/domain/workspaces";
import { accountRequest, AccountRequestError } from "@/components/workspace/account-api";
import type { VerifiedAccount } from "@/components/workspace/account-session";

/** Workspace writes from the browser: the person signs each one (`X-Embel-Account`); the server checks they may. */
export async function createWorkspace(account: VerifiedAccount, name: string, signal: AbortSignal) {
  return accountRequest("/api/workspaces", workspaceResponseSchema, {
    method: "POST",
    body: { name },
    expectedOwnerId: account.userId,
    signal,
  });
}

export async function renameWorkspace(
  account: VerifiedAccount,
  workspace: Pick<WorkspaceSummary, "id">,
  name: string,
  signal: AbortSignal,
) {
  return accountRequest(`/api/workspaces/${workspace.id}`, workspaceResponseSchema, {
    method: "PATCH",
    body: { name },
    expectedOwnerId: account.userId,
    signal,
  });
}

export async function deleteWorkspace(
  account: VerifiedAccount,
  workspace: Pick<WorkspaceSummary, "id">,
  signal: AbortSignal,
) {
  return accountRequest(`/api/workspaces/${workspace.id}`, workspaceDeletionResponseSchema, {
    method: "DELETE",
    body: {},
    expectedOwnerId: account.userId,
    signal,
  });
}

/** What to tell the person when a workspace write fails, in plain words. */
export function workspaceErrorMessage(error: unknown, action: "create" | "rename" | "delete") {
  if (error instanceof AccountRequestError) {
    if (error.code === "workspace_limit") return "You already own 5 workspaces, the most one person can have.";
    if (error.code === "first_workspace") return "Your first workspace can only be deleted together with your account.";
    if (error.code === "workspace_deletion_incomplete")
      return "The workspace wasn’t fully deleted. Some of its brands may already be gone. Try again to finish.";
    if (error.status === 401) return "Sign in again to continue.";
    if (error.status === 404 || error.code === "workspace_unavailable")
      return "This workspace isn’t available to you anymore.";
    if (error.status === 422) return "Use a name of 1 to 80 characters, without line breaks.";
  }
  if (action === "delete") return "The workspace couldn’t be deleted. Check your connection and try again.";
  return action === "create"
    ? "The workspace couldn’t be created. Check your connection and try again."
    : "The name couldn’t be saved. Check your connection and try again.";
}

/** Switching from a brand page would follow that brand straight back to its workspace, so the switch opens Home. */
export function leavesBrandPage(pathname: string) {
  return /^\/brands\/(?:account\/)?[0-9a-f-]{36}(?:\/|$)/i.test(pathname);
}
