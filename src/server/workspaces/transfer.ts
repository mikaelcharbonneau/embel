import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { transferResponseSchema, type TransferCandidate } from "@/domain/workspace-transfer";
import { ApiError, logServerError, type ApiErrorCode } from "../http/errors";
import { listWorkspaces } from "./index";

// Transferring a workspace (docs/workspaces.md, part 6). Everything is decided by the database with the person's own
// login (public.transfer_workspace_ownership): only the owner can hand it over, and only to someone already a member.

const failures: Record<string, ApiErrorCode> = {
  transfer_member_required: "transfer_member_required",
  transfer_owner_limit: "transfer_owner_limit",
  unauthenticated: "unauthenticated",
};

function databaseFailure(error: { code?: unknown; message?: unknown } | null) {
  if (!error) return;
  const mapped = typeof error.message === "string" ? failures[error.message] : undefined;
  if (mapped) throw new ApiError(mapped);
  if (error.code === "P0002" || error.code === "PGRST116") throw new ApiError("not_found");
  if (error.code === "22023") throw new ApiError("invalid_input");
  throw new ApiError("integration_unavailable");
}

/** What public.transfer_workspace_ownership answers. */
const transferResultSchema = z.object({ workspaceId: z.uuid(), ownerId: z.uuid(), freeAllowanceEnded: z.boolean() });

const candidateRowsSchema = z.array(
  z.object({
    user_id: z.uuid(),
    email: z.string().nullable(),
    full_name: z.string().nullable(),
  }),
);

/** The members the owner can hand the workspace to. A member or a stranger is told it is not found. */
export async function listTransferCandidates(
  client: SupabaseClient,
  workspaceId: string,
): Promise<TransferCandidate[]> {
  const { data, error } = await client.rpc("workspace_transfer_candidates", { p_workspace_id: workspaceId });
  databaseFailure(error);
  const rows = candidateRowsSchema.safeParse(data ?? []);
  if (!rows.success) throw new ApiError("integration_unavailable");
  return rows.data.map((row) => ({
    userId: row.user_id.toLowerCase(),
    email: row.email?.slice(0, 320) ?? null,
    name: row.full_name?.trim().slice(0, 200) || null,
  }));
}

/**
 * Hands the workspace to `newOwnerId`, then (best effort) points its Stripe customer at the new owner's email. The
 * email comes from the members list read just before, with the same login.
 */
export async function transferWorkspace(
  client: SupabaseClient,
  workspaceId: string,
  newOwnerId: string,
  followBilling: (workspaceId: string, email: string | null) => Promise<unknown>,
) {
  const candidates = await listTransferCandidates(client, workspaceId);
  const chosen = candidates.find((candidate) => candidate.userId === newOwnerId.toLowerCase());
  if (!chosen) throw new ApiError("transfer_member_required");
  const { data, error } = await client.rpc("transfer_workspace_ownership", {
    p_workspace_id: workspaceId,
    p_new_owner: chosen.userId,
  });
  databaseFailure(error);
  const result = transferResultSchema.safeParse(data);
  if (!result.success || result.data.workspaceId.toLowerCase() !== workspaceId.toLowerCase())
    throw new ApiError("integration_unavailable");
  // The transfer stands whatever happens to billing; a failure there is logged.
  try {
    await followBilling(workspaceId, chosen.email);
  } catch (failure) {
    logServerError("workspace_transfer_billing", failure);
  }
  return transferResponseSchema.parse({
    workspaceId: result.data.workspaceId.toLowerCase(),
    ownerId: result.data.ownerId.toLowerCase(),
    freeAllowanceEnded: result.data.freeAllowanceEnded,
    workspaces: await listWorkspaces(client).catch((failure: unknown) => {
      logServerError("workspace_transfer_list", failure);
      return null;
    }),
  });
}
