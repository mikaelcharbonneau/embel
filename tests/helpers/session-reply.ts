import type { WorkspaceSummary } from "@/domain/workspaces";

/**
 * A signed-in `GET /api/session` answer for browser tests. Without `workspaceId` the person works in their first
 * workspace with the same id, as an account from before part 3 of workspaces does; tests about workspaces pass a
 * different id (docs/workspaces-part3-contract.md).
 */
export function sessionReply(userId: string, workspaceId = userId, workspaces?: WorkspaceSummary[]) {
  return {
    user: { id: userId },
    workspaceId,
    workspaces: workspaces ?? [
      { id: workspaceId, name: "My workspace", role: "owner" as const, first: true, memberCount: 1 },
    ],
  };
}
