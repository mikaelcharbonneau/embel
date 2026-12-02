import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { z } from "zod";
import { createRouteAuthClient } from "./client";
import { ApiError } from "../http/errors";
import { WORKSPACE_HEADER } from "@/domain/workspaces";

/** Route handlers only: normal account APIs share provider-verified confirmation
 * checks, and refreshed cookies must be written to the response. */
export async function getVerifiedAccountContext(requestSignal?: AbortSignal) {
  const client = await createRouteAuthClient(requestSignal);
  // Auth server validation; never authorize from getSession() or editable user_metadata.
  const { data, error } = await client.auth.getUser().catch(() => {
    throw new ApiError("integration_unavailable");
  });
  if (error && (error.name === "AuthRetryableFetchError" || error.status === 429 || (error.status ?? 0) >= 500)) {
    throw new ApiError("integration_unavailable");
  }
  if (error || !data.user || data.user.is_anonymous || !data.user.email_confirmed_at)
    throw new ApiError("unauthenticated");
  return { client, user: data.user };
}

/** The signed-in person alone, for routes about the person and not a workspace's data (admin, account). */
export async function getPersonContext(requestSignal?: AbortSignal) {
  const { client, user } = await getVerifiedAccountContext(requestSignal);
  return { client, userId: user.id };
}
export type PersonContext = Awaited<ReturnType<typeof getPersonContext>>;

/** The workspace a request names in `X-Embel-Workspace`, or null when it names none. A value that is not an id is
 * refused rather than ignored, so a damaged header never quietly falls back to another workspace. */
export async function requestedWorkspace(): Promise<string | null> {
  const value = (await headers()).get(WORKSPACE_HEADER);
  if (value === null) return null;
  const parsed = z.uuid().safeParse(value.trim());
  if (!parsed.success) throw new ApiError("invalid_input");
  return parsed.data.toLowerCase();
}

const workspaceIdSchema = z.uuid().nullable();

/**
 * The person's current workspace (`public.current_workspace`): the requested one when they belong to it, else the one
 * they last chose, else their first. `strict` refuses a requested workspace they no longer belong to instead of
 * answering another one, so a stale tab never writes into a different workspace than it shows.
 */
export async function resolveWorkspace(
  client: SupabaseClient,
  requested: string | null,
  mode: "strict" | "fallback" = "strict",
): Promise<string> {
  const { data, error } = await client.rpc("current_workspace", requested ? { p_requested: requested } : {});
  if (error) throw new ApiError("integration_unavailable");
  const parsed = workspaceIdSchema.safeParse(data);
  if (!parsed.success) throw new ApiError("integration_unavailable");
  const workspace = parsed.data?.toLowerCase() ?? null;
  if (requested && workspace !== requested && mode === "strict") throw new ApiError("workspace_unavailable");
  // Every account has a first workspace from sign-up on; none at all means the account is not ready.
  if (!workspace) throw new ApiError("workspace_unavailable");
  return workspace;
}

/** The workspace a brand belongs to, read with the person's own login: row security only shows brands of the
 * workspaces they belong to, so an unknown or foreign brand is simply not found. Brands in the trash count. */
async function brandWorkspace(client: SupabaseClient, projectId: unknown): Promise<string> {
  const id = z.uuid().safeParse(projectId);
  if (!id.success) throw new ApiError("not_found");
  const { data, error } = await client.from("projects").select("id,owner_id").eq("id", id.data).maybeSingle();
  if (error) throw new ApiError("integration_unavailable");
  const row = z.object({ id: z.uuid(), owner_id: z.uuid() }).safeParse(data);
  if (!row.success || row.data.id.toLowerCase() !== id.data.toLowerCase()) throw new ApiError("not_found");
  return row.data.owner_id.toLowerCase();
}

/**
 * The signed-in person and the workspace the request acts in. Workspace routes use the workspace the browser names
 * in `X-Embel-Workspace` (checked for membership; without the header, the person's current workspace). Brand routes
 * pass the brand: they act in the brand's own workspace, whichever one the browser shows, and the browser follows.
 * `userId` is the person (daily limits, profile, sign-in checks); `workspaceId` owns the data (`owner_id`, the first
 * segment of storage paths, credits).
 */
export async function getAuthenticatedContext(scope: { projectId?: unknown; signal?: AbortSignal } = {}) {
  const { client, user } = await getVerifiedAccountContext(scope.signal);
  const workspaceId =
    "projectId" in scope
      ? await brandWorkspace(client, scope.projectId)
      : await resolveWorkspace(client, await requestedWorkspace());
  return { client, userId: user.id, workspaceId };
}

const roleSchema = z.array(z.object({ id: z.uuid(), role: z.enum(["owner", "member"]) }));

/** Refuses unless the person owns the workspace (billing, rename, delete). A member is told it is not found, as
 * for a workspace they don't belong to. */
export async function assertWorkspaceOwner(auth: Pick<AuthenticatedContext, "client" | "workspaceId">) {
  const { data, error } = await auth.client.rpc("list_my_workspaces");
  if (error) throw new ApiError("integration_unavailable");
  const rows = roleSchema.safeParse(data);
  if (!rows.success) throw new ApiError("integration_unavailable");
  const row = rows.data.find((entry) => entry.id.toLowerCase() === auth.workspaceId);
  if (row?.role !== "owner") throw new ApiError("not_found");
}

export type AuthenticatedContext = Awaited<ReturnType<typeof getAuthenticatedContext>>;
