import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { z } from "zod";
import { getVerifiedAccountContext } from "../auth/context";
import { ApiError, logServerError } from "../http/errors";
import { cancelSubscriptionsForDeletion } from "../billing/account-deletion";
import {
  cancelActiveGenerations,
  removeOwnedFiles,
  runWorkspaceDeletion,
  supabaseWorkspaceDeletionStore,
  type WorkspaceDeletionStore,
} from "../workspaces/deletion";
import { accountAdminClient } from "./admin";
import type { DeletionBlocker } from "@/domain/workspace-transfer";
import { accountDeletionBlockers } from "./deletion-blockers";

/** Deleting an account needs a sign-in from the last 15 minutes. */
export const FRESH_SIGN_IN_SECONDS = 15 * 60;

export const accountDeletionInputSchema = z.strictObject({ confirmEmail: z.string().trim().min(3).max(320) });

const amrSchema = z.array(z.union([z.string(), z.object({ method: z.string(), timestamp: z.number() })]));

/** The newest sign-in time recorded in the session's access token ("amr"), in seconds. */
export function sessionSignedInAt(claims: unknown): number | null {
  if (!claims || typeof claims !== "object") return null;
  const amr = amrSchema.safeParse((claims as { amr?: unknown }).amr);
  if (!amr.success) return null;
  const times = amr.data.flatMap((entry) =>
    typeof entry === "object" && Number.isFinite(entry.timestamp) ? [entry.timestamp] : [],
  );
  return times.length ? Math.max(...times) : null;
}

export function assertFreshSignIn(claims: unknown, nowSeconds = Date.now() / 1000) {
  const signedInAt = sessionSignedInAt(claims);
  if (signedInAt === null || signedInAt > nowSeconds + 60 || nowSeconds - signedInAt > FRESH_SIGN_IN_SECONDS) {
    throw new ApiError("reauthentication_required");
  }
}

/** Typed-email confirmation: case-insensitive, surrounding spaces ignored. */
export function assertConfirmationEmail(user: Pick<User, "email">, typed: string) {
  const email = user.email?.trim().toLowerCase();
  if (!email || typed.trim().toLowerCase() !== email) throw new ApiError("confirmation_mismatch");
}

/** The verified person, with the sign-in time of this session checked against the Auth server. */
export async function getDeletionContext(signal?: AbortSignal) {
  const { client, user } = await getVerifiedAccountContext(signal);
  const { data, error } = await client.auth.getClaims().catch(() => ({ data: null, error: new Error("claims") }));
  if (error || !data?.claims || data.claims.sub !== user.id) throw new ApiError("unauthenticated");
  return { client, user, claims: data.claims as unknown };
}
export type DeletionContext = Awaited<ReturnType<typeof getDeletionContext>>;

/** A workspace the account owns besides a first workspace whose id is the account's own. */
export type OwnedWorkspace = { workspaceId: string; memberCount: number };

/** The server-side steps of one deletion. Every step can be repeated safely. The workspace steps delete the account's
 * other workspaces first (docs/workspaces.md); a first workspace with the account's own id goes with the account. */
export interface AccountDeletionStore extends WorkspaceDeletionStore {
  ownedWorkspaces(ownerId: string): Promise<OwnedWorkspace[]>;
  /** Every workspace the account owns that someone else belongs to, its first workspace included (part 6). */
  blockers(ownerId: string): Promise<DeletionBlocker[]>;
  /** The account's first workspace with its own id was handed to someone else: it stays, with its work, plan and
   * files under `<account id>/` (part 6). */
  keepsFirstWorkspace(ownerId: string): Promise<boolean>;
  begin(ownerId: string): Promise<void>;
  purge(ownerId: string): Promise<number>;
  /** Resolves when the Auth user is gone, including when it already was. */
  deleteAuthUser(ownerId: string): Promise<void>;
  complete(ownerId: string): Promise<void>;
}

/** Account deletion is refused while the person owns a workspace that other people use (owner decision, December 1):
 * they transfer it or remove the members first. */
export function assertNoSharedWorkspaces(owned: readonly OwnedWorkspace[], blockers: readonly DeletionBlocker[] = []) {
  if (blockers.length) throw new WorkspaceHasMembersError(blockers);
  if (owned.some((workspace) => workspace.memberCount > 1)) throw new ApiError("workspace_has_members");
}

/** The refusal, with the workspaces it is about so Settings can name them. */
export class WorkspaceHasMembersError extends ApiError {
  constructor(readonly workspaces: readonly DeletionBlocker[]) {
    super("workspace_has_members");
  }
}

/**
 * Deletes one account: each workspace it owns (rows, files, the workspace), then its own rows (one database
 * transaction, which also keeps the anonymised accounting records), then every Storage object under the account's
 * prefix, then the Auth user, then the receipt is closed. A failure at any point leaves pending receipts, and running
 * this again (by the person, or by the cleanup job) continues from wherever the last attempt stopped.
 */
export async function runAccountDeletion(ownerId: string, store: AccountDeletionStore) {
  if (!z.uuid().safeParse(ownerId).success) throw new ApiError("invalid_input");
  const owned = await store.ownedWorkspaces(ownerId);
  assertNoSharedWorkspaces(owned, await store.blockers(ownerId));
  await store.begin(ownerId);
  let deletedRows = 0,
    deletedFiles = 0;
  for (const { workspaceId } of owned) {
    const result = await runWorkspaceDeletion(workspaceId, store);
    deletedRows += result.deletedRows;
    deletedFiles += result.deletedFiles;
  }
  deletedRows += await store.purge(ownerId);
  // Always the first page: removed objects disappear from the listing, so an
  // interrupted run resumes with whatever is still there. Files under the account's own id belong to its first
  // workspace, which stays when it was handed to someone else.
  if (!(await store.keepsFirstWorkspace(ownerId))) deletedFiles += await removeOwnedFiles(ownerId, store);
  await store.deleteAuthUser(ownerId);
  await store.complete(ownerId);
  return { deletedRows, deletedFiles };
}

function rpcFailure(step: string, error: { code?: string; message?: string } | null) {
  if (!error) return;
  throw Object.assign(new Error(`account_deletion_${step}`), {
    code: typeof error.code === "string" ? error.code : undefined,
  });
}

const ownedSchema = z.array(z.object({ workspace_id: z.uuid(), member_count: z.number().int().positive() }));

/** The store backed by Supabase with the server's secret key. */
export function supabaseDeletionStore(admin: SupabaseClient): AccountDeletionStore {
  return {
    ...supabaseWorkspaceDeletionStore(admin),
    async ownedWorkspaces(ownerId) {
      const { data, error } = await admin.rpc("account_owned_workspaces", { p_owner: ownerId });
      rpcFailure("owned_workspaces", error);
      return ownedSchema
        .parse(data ?? [])
        .map((row) => ({ workspaceId: row.workspace_id.toLowerCase(), memberCount: row.member_count }));
    },
    blockers: (ownerId) => accountDeletionBlockers(admin, ownerId),
    async keepsFirstWorkspace(ownerId) {
      const { data, error } = await admin.rpc("account_first_workspace_kept", { p_owner: ownerId });
      rpcFailure("first_workspace_kept", error);
      return z.boolean().parse(data);
    },
    async begin(ownerId) {
      const { error } = await admin.rpc("account_deletion_begin", { p_owner: ownerId });
      // A resumed deletion whose Auth user is already gone has no row to start from.
      if (error && error.code !== "P0002") rpcFailure("begin", error);
    },
    async purge(ownerId) {
      const { data, error } = await admin.rpc("account_deletion_purge", { p_owner: ownerId });
      rpcFailure("purge", error);
      const parsed = z.object({ deletedRows: z.number().int().nonnegative() }).safeParse(data);
      if (!parsed.success) throw new Error("account_deletion_purge_result");
      return parsed.data.deletedRows;
    },
    async deleteAuthUser(ownerId) {
      const { error } = await admin.auth.admin.deleteUser(ownerId, false);
      if (error && error.status !== 404)
        throw Object.assign(new Error("account_deletion_auth_user"), {
          code: error.code ?? String(error.status ?? ""),
        });
    },
    async complete(ownerId) {
      const { error } = await admin.rpc("account_deletion_complete", { p_owner: ownerId });
      rpcFailure("complete", error);
    },
  };
}

/** The whole request: confirmation, freshness, stopping work and billing, deleting, signing out. */
export async function deleteSignedInAccount(
  context: DeletionContext,
  confirmEmail: string,
  admin: SupabaseClient = accountAdminClient(),
  cancelBilling: (admin: SupabaseClient, ownerId: string) => Promise<number> = cancelSubscriptionsForDeletion,
) {
  assertConfirmationEmail(context.user, confirmEmail);
  assertFreshSignIn(context.claims);
  const store = supabaseDeletionStore(admin);
  let owned: OwnedWorkspace[], blockers: DeletionBlocker[], keepsFirst: boolean;
  try {
    [owned, blockers, keepsFirst] = await Promise.all([
      store.ownedWorkspaces(context.user.id),
      store.blockers(context.user.id),
      store.keepsFirstWorkspace(context.user.id),
    ]);
  } catch (error) {
    logServerError("account_deletion_owned_workspaces", error);
    throw new ApiError("integration_unavailable");
  }
  assertNoSharedWorkspaces(owned, blockers);
  // The account's own id names its first workspace when it existed before workspaces had their own ids, unless that
  // workspace was handed to someone else: its work and plan are then theirs.
  const owners = [
    ...(keepsFirst ? [] : [context.user.id.toLowerCase()]),
    ...owned.map((workspace) => workspace.workspaceId),
  ];
  await cancelActiveGenerations(context.client, owners);
  // Before the purge removes each workspace's link to its Stripe customer.
  for (const owner of owners) await cancelBilling(admin, owner);
  try {
    await runAccountDeletion(context.user.id, store);
  } catch (error) {
    logServerError("account_deletion_incomplete", error);
    throw new ApiError("deletion_incomplete");
  }
  // The Auth user and its sessions are gone; clear this browser's cookies too.
  await context.client.auth.signOut({ scope: "local" }).catch(() => undefined);
}
