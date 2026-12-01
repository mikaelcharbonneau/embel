import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { brandMoveSchema, type BrandMove } from "@/domain/brand-move";
import { ApiError, logServerError, type ApiErrorCode } from "../http/errors";

// Moving a brand to another workspace (docs/workspaces.md, part 6; the database half is
// supabase/migrations/20261202140000_brand_move.sql). The person asks with their own login
// (public.request_brand_move checks they own the brand's workspace and belong to the target);
// the server then runs the steps below with the secret key. Every step can be repeated: a
// failure leaves the move where it stopped, asking again (or the daily clean-up job) resumes it,
// and the brand stays usable in its old workspace until the re-key commits.

const BUCKET = "fluid-assets";
/** Storage API page and batch size. */
const PAGE = 100;
/** The most pages one step walks (100 × 200 files), and the most rounds of copy, re-key, clean-up. */
const MAX_PAGES = 200;
const MAX_ROUNDS = 6;
/** A re-key refused because the brand changed while it ran (brand_changed, a deadlock, a lock wait) is tried again. */
const REKEY_ATTEMPTS = 3;
const RETRYABLE_REKEY = new Set(["40001", "40P01", "55P03"]);

export type BrandMoveStep = BrandMove & { filesPending?: boolean };
export type FileCopy = { source: string; target: string };

/** The server-side steps of one move. Every step can be repeated safely. */
export interface BrandMoveStore {
  status(moveId: string): Promise<BrandMoveStep>;
  /** Files of the brand under the source workspace whose copy under the target is missing. */
  pendingCopies(moveId: string): Promise<FileCopy[]>;
  /** Resolves when the target holds the file, including when it already did. */
  copyFile(file: FileCopy): Promise<void>;
  recordCopies(moveId: string, count: number): Promise<void>;
  rekey(moveId: string): Promise<BrandMoveStep>;
  /** Once moved: the old files whose copy exists. Once cancelling: the copies. */
  pendingRemovals(moveId: string): Promise<string[]>;
  removeFiles(paths: string[]): Promise<number>;
  recordRemovals(moveId: string, count: number): Promise<void>;
  finish(moveId: string): Promise<BrandMoveStep>;
}

function assertCopyPath(move: BrandMove, file: FileCopy) {
  const source = `${move.sourceWorkspaceId}/`;
  const parts = file.source.split("/");
  const brandFile = parts[1] === move.projectId || parts[1] === "home";
  if (
    !file.source.startsWith(source) ||
    !brandFile ||
    parts.some((part) => !part) ||
    file.target !== `${move.targetWorkspaceId}${file.source.slice(move.sourceWorkspaceId.length)}`
  )
    throw new Error("brand_move_path_refused");
}

function assertRemovalPath(move: BrandMove, path: string) {
  const workspace = move.state === "moved" ? move.sourceWorkspaceId : move.targetWorkspaceId;
  const parts = path.split("/");
  if (
    (move.state !== "moved" && move.state !== "cancelling") ||
    parts[0] !== workspace ||
    (parts[1] !== move.projectId && parts[1] !== "home") ||
    parts.length < 3 ||
    parts.some((part) => !part)
  )
    throw new Error("brand_move_path_refused");
}

async function copyPendingFiles(move: BrandMove, store: BrandMoveStore) {
  let copied = 0;
  let previous = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    // Always the first page: copied files leave the listing, so an interrupted run resumes with what is left.
    const files = await store.pendingCopies(move.id);
    if (!files.length) return copied;
    // Storage reporting copies as done while none appears would loop forever.
    if (files.every((file) => previous.has(file.source))) throw new Error("brand_move_files_not_copied");
    for (const file of files) assertCopyPath(move, file);
    for (const file of files) await store.copyFile(file);
    await store.recordCopies(move.id, files.length);
    copied += files.length;
    previous = new Set(files.map((file) => file.source));
  }
  throw new Error("brand_move_files_too_many");
}

async function removePendingFiles(move: BrandMove, store: BrandMoveStore) {
  let removed = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const paths = await store.pendingRemovals(move.id);
    if (!paths.length) return removed;
    for (const path of paths) assertRemovalPath(move, path);
    let removedThisPage = 0;
    for (let index = 0; index < paths.length; index += PAGE)
      removedThisPage += await store.removeFiles(paths.slice(index, index + PAGE));
    if (removedThisPage === 0) throw new Error("brand_move_files_not_removed");
    await store.recordRemovals(move.id, removedThisPage);
    removed += removedThisPage;
  }
  throw new Error("brand_move_files_too_many");
}

async function rekeyWithRetry(moveId: string, store: BrandMoveStore) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await store.rekey(moveId);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (attempt >= REKEY_ATTEMPTS || typeof code !== "string" || !RETRYABLE_REKEY.has(code)) throw error;
    }
  }
}

/**
 * Runs a move from wherever it stands to its end: copy the files, re-key the brand (one
 * transaction), delete the old files, finish. A move cancelled at the re-key deletes its copies
 * instead. Returns the move once it is completed or cancelled; throws when a step fails, leaving
 * the move to be resumed.
 */
export async function runBrandMove(moveId: string, store: BrandMoveStore): Promise<BrandMove> {
  if (!z.uuid().safeParse(moveId).success) throw new ApiError("invalid_input");
  let move = await store.status(moveId);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    switch (move.state) {
      case "completed":
      case "cancelled":
        return move;
      case "copying":
        await copyPendingFiles(move, store);
        move = await rekeyWithRetry(moveId, store);
        break;
      case "moved":
        // A file written to the old path while the re-key ran is copied before the old files go.
        await copyPendingFiles(move, store);
        await removePendingFiles(move, store);
        move = await store.finish(moveId);
        break;
      case "cancelling":
        await removePendingFiles(move, store);
        move = await store.finish(moveId);
        break;
    }
  }
  if (move.state === "completed" || move.state === "cancelled") return move;
  throw new Error("brand_move_unfinished");
}

function rpcFailure(step: string, error: { code?: string; message?: string } | null) {
  if (!error) return;
  throw Object.assign(new Error(`brand_move_${step}`), {
    code: typeof error.code === "string" ? error.code : undefined,
  });
}

const stepSchema = brandMoveSchema.extend({ filesPending: z.boolean().optional() });
const copiesSchema = z.array(z.object({ source_path: z.string().min(1), target_path: z.string().min(1) }));

/** The store backed by Supabase with the server's secret key. */
export function supabaseBrandMoveStore(admin: SupabaseClient): BrandMoveStore {
  const step = async (name: string, fn: string, moveId: string) => {
    const { data, error } = await admin.rpc(fn, { p_move: moveId });
    rpcFailure(name, error);
    return stepSchema.parse(data);
  };
  return {
    status: (moveId) => step("status", "brand_move_status", moveId),
    rekey: (moveId) => step("rekey", "brand_move_rekey", moveId),
    finish: (moveId) => step("finish", "brand_move_finish", moveId),
    async pendingCopies(moveId) {
      const { data, error } = await admin.rpc("brand_move_pending_copies", { p_move: moveId, p_limit: PAGE });
      rpcFailure("pending_copies", error);
      return copiesSchema.parse(data ?? []).map((row) => ({ source: row.source_path, target: row.target_path }));
    },
    async copyFile(file) {
      const { error } = await admin.storage.from(BUCKET).copy(file.source, file.target);
      if (!error) return;
      // Already there: an earlier attempt copied it (nothing else can write under the target before the re-key).
      const status = (error as { status?: unknown; statusCode?: unknown }).status;
      const statusCode = (error as { statusCode?: unknown }).statusCode;
      if (status === 409 || statusCode === "409") return;
      throw Object.assign(new Error("brand_move_copy_file"), { code: "storage" });
    },
    async recordCopies(moveId, count) {
      const { error } = await admin.rpc("brand_move_record_copies", { p_move: moveId, p_count: count });
      rpcFailure("record_copies", error);
    },
    async pendingRemovals(moveId) {
      const { data, error } = await admin.rpc("brand_move_pending_removals", { p_move: moveId, p_limit: PAGE });
      rpcFailure("pending_removals", error);
      return z.array(z.string().min(1)).parse(data ?? []);
    },
    async removeFiles(paths) {
      const { data, error } = await admin.storage.from(BUCKET).remove(paths);
      if (error) throw Object.assign(new Error("brand_move_remove_files"), { code: "storage" });
      return data?.length ?? 0;
    },
    async recordRemovals(moveId, count) {
      const { error } = await admin.rpc("brand_move_record_removals", { p_move: moveId, p_count: count });
      rpcFailure("record_removals", error);
    },
  };
}

const requestFailures: Record<string, ApiErrorCode> = {
  brand_busy: "brand_busy",
  brand_linked_names: "brand_linked_names",
  brand_move_active: "brand_move_active",
  move_target_unavailable: "move_target_unavailable",
  project_deleted: "brand_deleted",
  unauthenticated: "unauthenticated",
};

function requestFailure(error: { code?: unknown; message?: unknown } | null) {
  if (!error) return;
  const mapped = typeof error.message === "string" ? requestFailures[error.message] : undefined;
  if (mapped) throw new ApiError(mapped);
  if (error.code === "P0002" || error.code === "PGRST116") throw new ApiError("not_found");
  // Two requests for the same brand at once: the database keeps one open move per brand.
  if (error.code === "23505") throw new ApiError("brand_move_active");
  if (error.code === "22023") throw new ApiError("invalid_input");
  throw new ApiError("integration_unavailable");
}

/** Opens (or resumes) the move with the person's own login: the database decides who may move what where. */
export async function requestBrandMove(client: SupabaseClient, projectId: string, targetWorkspaceId: string) {
  const { data, error } = await client.rpc("request_brand_move", {
    p_project_id: projectId,
    p_target_workspace_id: targetWorkspaceId,
  });
  requestFailure(error);
  const move = brandMoveSchema.safeParse(data);
  if (!move.success || move.data.projectId.toLowerCase() !== projectId.toLowerCase())
    throw new ApiError("integration_unavailable");
  return move.data;
}

/** The brand's latest move, read with the person's own login (members of either workspace). */
export async function readBrandMove(client: SupabaseClient, projectId: string): Promise<BrandMove | null> {
  const { data, error } = await client.rpc("get_brand_move", { p_project_id: projectId });
  requestFailure(error);
  if (data === null || data === undefined) return null;
  const move = brandMoveSchema.safeParse(data);
  if (!move.success) throw new ApiError("integration_unavailable");
  return move.data;
}

/** The whole request: open or resume the move, then run it to its end in this request. */
export async function moveBrand(
  client: SupabaseClient,
  projectId: string,
  targetWorkspaceId: string,
  admin: () => SupabaseClient,
): Promise<BrandMove> {
  const requested = await requestBrandMove(client, projectId, targetWorkspaceId);
  try {
    return await runBrandMove(requested.id, supabaseBrandMoveStore(admin()));
  } catch (error) {
    if (error instanceof ApiError && error.code === "integration_unavailable") throw error;
    logServerError("brand_move_incomplete", error);
    throw new ApiError("move_incomplete");
  }
}

/** The clean-up job: finishes moves left unfinished for 15 minutes. Returns how many finished and failed. */
export async function resumePendingBrandMoves(admin: SupabaseClient) {
  const { data, error } = await admin.rpc("brand_moves_pending", { p_min_age: "15 minutes", p_limit: 20 });
  rpcFailure("pending", error);
  const rows = z.array(z.object({ move_id: z.uuid() })).parse(data ?? []);
  const store = supabaseBrandMoveStore(admin);
  let finished = 0,
    failed = 0;
  for (const row of rows) {
    try {
      await runBrandMove(row.move_id, store);
      finished += 1;
    } catch (failure) {
      failed += 1;
      logServerError("brand_move_resume_failed", failure);
    }
  }
  return { finished, failed };
}
