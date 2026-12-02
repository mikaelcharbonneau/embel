import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ACTIVE_RUN_STATUSES } from "@/domain/generation-run";
import { ApiError, logServerError } from "../http/errors";

const BUCKET = "fluid-assets";
/** Storage API batch size, and the most pages one deletion walks (500 × 400 files). */
const REMOVE_BATCH = 100;
const LIST_PAGE = 500;
const MAX_FILE_PAGES = 400;

/** The Storage side of a deletion: the files under `<owner>/`, where the owner is an account or a workspace. */
export interface OwnerFileStore {
  listFiles(ownerId: string): Promise<string[]>;
  removeFiles(paths: string[]): Promise<number>;
  recordFilesRemoved(ownerId: string, count: number): Promise<void>;
}

/** The server-side steps of deleting one workspace. Every step can be repeated safely. */
export interface WorkspaceDeletionStore extends OwnerFileStore {
  beginWorkspace(workspaceId: string): Promise<void>;
  purgeWorkspace(workspaceId: string): Promise<number>;
  completeWorkspace(workspaceId: string): Promise<void>;
}

/** Deletes every Storage object under `<owner>/`, 100 at a time, always listing from the start so an interrupted run
 * resumes with whatever is left. */
export async function removeOwnedFiles(ownerId: string, store: OwnerFileStore) {
  const prefix = `${ownerId.toLowerCase()}/`;
  let removed = 0;
  for (let page = 0; page < MAX_FILE_PAGES; page++) {
    const names = await store.listFiles(ownerId);
    if (!names.length) return removed;
    if (names.some((name) => !name.startsWith(prefix))) throw new Error("account_file_outside_prefix");
    let removedThisPage = 0;
    for (let index = 0; index < names.length; index += REMOVE_BATCH) {
      removedThisPage += await store.removeFiles(names.slice(index, index + REMOVE_BATCH));
    }
    // Storage reporting nothing removed for listed files would loop forever.
    if (removedThisPage === 0) throw new Error("account_files_not_removed");
    await store.recordFilesRemoved(ownerId, removedThisPage);
    removed += removedThisPage;
  }
  throw new Error("account_files_too_many");
}

/**
 * Deletes one workspace: its rows (one database transaction, which keeps the anonymised accounting records), then its
 * files under `<workspace>/`, then the workspace itself and its memberships. A failure leaves a pending receipt; the
 * owner trying again, the account deletion or the daily clean-up job continues from where it stopped.
 */
export async function runWorkspaceDeletion(workspaceId: string, store: WorkspaceDeletionStore) {
  if (!z.uuid().safeParse(workspaceId).success) throw new ApiError("invalid_input");
  const id = workspaceId.toLowerCase();
  await store.beginWorkspace(id);
  const deletedRows = await store.purgeWorkspace(id);
  const deletedFiles = await removeOwnedFiles(id, store);
  await store.completeWorkspace(id);
  return { deletedRows, deletedFiles };
}

function rpcFailure(step: string, error: { code?: string; message?: string } | null) {
  if (!error) return;
  throw Object.assign(new Error(`workspace_deletion_${step}`), {
    code: typeof error.code === "string" ? error.code : undefined,
  });
}

/** The Storage steps backed by Supabase with the server's secret key (shared with account deletion). */
export function supabaseOwnerFileStore(admin: SupabaseClient): OwnerFileStore {
  return {
    async listFiles(ownerId) {
      const { data, error } = await admin.rpc("account_storage_objects", {
        p_owner: ownerId,
        p_after: null,
        p_limit: LIST_PAGE,
      });
      rpcFailure("list_files", error);
      return z.array(z.string()).parse(data ?? []);
    },
    async removeFiles(paths) {
      const { data, error } = await admin.storage.from(BUCKET).remove(paths);
      if (error) throw Object.assign(new Error("deletion_remove_files"), { code: "storage" });
      return data?.length ?? 0;
    },
    async recordFilesRemoved(ownerId, count) {
      const { error } = await admin.rpc("account_deletion_files_removed", { p_owner: ownerId, p_count: count });
      rpcFailure("record_files", error);
    },
  };
}

/** The workspace steps backed by Supabase with the server's secret key. */
export function supabaseWorkspaceDeletionStore(admin: SupabaseClient): WorkspaceDeletionStore {
  return {
    ...supabaseOwnerFileStore(admin),
    async beginWorkspace(workspaceId) {
      const { error } = await admin.rpc("workspace_deletion_begin", { p_workspace: workspaceId });
      // A resumed deletion whose workspace row is already gone has nothing to start from.
      if (error && error.code !== "P0002") rpcFailure("begin", error);
    },
    async purgeWorkspace(workspaceId) {
      const { data, error } = await admin.rpc("workspace_deletion_purge", { p_workspace: workspaceId });
      rpcFailure("purge", error);
      const parsed = z.object({ deletedRows: z.number().int().nonnegative() }).safeParse(data);
      if (!parsed.success) throw new Error("workspace_deletion_purge_result");
      return parsed.data.deletedRows;
    },
    async completeWorkspace(workspaceId) {
      const { error } = await admin.rpc("workspace_deletion_complete", { p_workspace: workspaceId });
      rpcFailure("complete", error);
    },
  };
}

/** Asks running and queued generations of these owners (workspaces) to stop, with the person's own login
 * (`cancel_generation`). Best effort: the purge removes their records either way. */
export async function cancelActiveGenerations(client: SupabaseClient, ownerIds: readonly string[]) {
  if (!ownerIds.length) return 0;
  const { data, error } = await client
    .from("generation_runs")
    .select("id")
    .in("owner_id", [...ownerIds])
    .in("status", ACTIVE_RUN_STATUSES)
    .limit(200);
  if (error) {
    logServerError("deletion_cancel_list", error);
    return 0;
  }
  let cancelled = 0;
  for (const run of z
    .array(z.object({ id: z.uuid() }))
    .catch([])
    .parse(data ?? [])) {
    const result = await client.rpc("cancel_generation", { p_run_id: run.id });
    if (result.error) logServerError("deletion_cancel_run", result.error);
    else cancelled += 1;
  }
  return cancelled;
}

/** Finishes workspace deletions that stopped part-way. The owner (or the account deletion) already asked for them. */
export async function resumePendingWorkspaceDeletions(
  listPending: () => Promise<string[]>,
  store: WorkspaceDeletionStore,
) {
  let finished = 0,
    failed = 0;
  for (const workspaceId of await listPending()) {
    try {
      await runWorkspaceDeletion(workspaceId, store);
      finished += 1;
    } catch (error) {
      failed += 1;
      logServerError("workspace_deletion_resume_failed", error);
    }
  }
  return { finished, failed };
}

/**
 * The owner deletes a workspace that is not their first: the database checks they own it and opens the deletion (the
 * workspace disappears from its members' lists at once), then its runs are asked to stop, its Stripe subscription is
 * cancelled, and the rows, files and workspace are deleted with the server key.
 */
export async function deleteOwnedWorkspace(
  client: SupabaseClient,
  workspaceId: string,
  admin: SupabaseClient,
  cancelBilling: (admin: SupabaseClient, ownerId: string) => Promise<number>,
) {
  const { error } = await client.rpc("request_workspace_deletion", { p_workspace_id: workspaceId });
  if (error) {
    if (error.code === "P0002") throw new ApiError("not_found");
    if (error.message === "first_workspace") throw new ApiError("first_workspace");
    if (error.code === "42501") throw new ApiError("unauthenticated");
    throw new ApiError("integration_unavailable");
  }
  await cancelActiveGenerations(client, [workspaceId]);
  // Before the purge removes the workspace's link to its Stripe customer.
  await cancelBilling(admin, workspaceId);
  try {
    await runWorkspaceDeletion(workspaceId, supabaseWorkspaceDeletionStore(admin));
  } catch (error) {
    logServerError("workspace_deletion_incomplete", error);
    throw new ApiError("workspace_deletion_incomplete");
  }
}
