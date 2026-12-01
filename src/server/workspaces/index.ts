import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { workspaceSummarySchema, type WorkspaceSummary } from "@/domain/workspaces";
import { ApiError } from "../http/errors";

const rowSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.enum(["owner", "member"]),
  first: z.boolean(),
  member_count: z.number().int(),
});

/** Database errors of the workspace functions, as API answers. */
export function workspaceDatabaseError(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  if (error.code === "P0002" || error.code === "PGRST116") throw new ApiError("not_found");
  if (error.code === "42501") throw new ApiError("unauthenticated");
  if (error.message === "workspace_limit") throw new ApiError("workspace_limit");
  if (error.message === "first_workspace") throw new ApiError("first_workspace");
  if (error.code === "22023" || error.code === "23514") throw new ApiError("invalid_input");
  if (error.code === "40001" || error.code === "23505") throw new ApiError("conflict");
  throw new ApiError("integration_unavailable");
}

/** The person's workspaces (`public.list_my_workspaces`), their first workspace first. */
export async function listWorkspaces(client: SupabaseClient): Promise<WorkspaceSummary[]> {
  const { data, error } = await client.rpc("list_my_workspaces");
  workspaceDatabaseError(error);
  const rows = z
    .array(rowSchema)
    .max(100)
    .safeParse(data ?? []);
  if (!rows.success) throw new ApiError("integration_unavailable");
  return rows.data.map((row) =>
    workspaceSummarySchema.parse({
      id: row.id.toLowerCase(),
      name: row.name,
      role: row.role,
      first: row.first,
      memberCount: row.member_count,
    }),
  );
}

function returnedId(data: unknown): string {
  const id = z.uuid().safeParse(data);
  if (!id.success) throw new ApiError("integration_unavailable");
  return id.data.toLowerCase();
}

/** A new workspace owned by the person, which becomes their current one. */
export async function createWorkspace(client: SupabaseClient, name: string): Promise<string> {
  const { data, error } = await client.rpc("create_workspace", { p_name: name });
  workspaceDatabaseError(error);
  return returnedId(data);
}

/** Renames a workspace the person owns. */
export async function renameWorkspace(client: SupabaseClient, workspaceId: string, name: string): Promise<string> {
  const { data, error } = await client.rpc("rename_workspace", { p_workspace_id: workspaceId, p_name: name });
  workspaceDatabaseError(error);
  return returnedId(data);
}

/** Remembers the workspace the person chose, for their next visit and other devices. */
export async function rememberWorkspace(client: SupabaseClient, workspaceId: string): Promise<string> {
  const { data, error } = await client.rpc("set_current_workspace", { p_workspace_id: workspaceId });
  workspaceDatabaseError(error);
  return returnedId(data);
}

/** The person's workspaces with the one a request acts in, which must be in the list. */
export function withCurrent(workspaceId: string, workspaces: WorkspaceSummary[]) {
  if (!workspaces.some((workspace) => workspace.id === workspaceId)) throw new ApiError("workspace_unavailable");
  return { workspaceId, workspaces };
}
