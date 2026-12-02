import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { DeletionBlocker } from "@/domain/workspace-transfer";
import { privateJson } from "../http/errors";

const rowsSchema = z.array(
  z.object({ workspace_id: z.uuid(), name: z.string().min(1).max(80), member_count: z.number().int().min(2) }),
);

/** The workspaces the account owns that other people belong to (public.account_deletion_blockers, server only). */
export async function accountDeletionBlockers(admin: SupabaseClient, ownerId: string): Promise<DeletionBlocker[]> {
  const { data, error } = await admin.rpc("account_deletion_blockers", { p_owner: ownerId });
  if (error)
    throw Object.assign(new Error("account_deletion_blockers"), {
      code: typeof error.code === "string" ? error.code : undefined,
    });
  return rowsSchema
    .parse(data ?? [])
    .slice(0, 100)
    .map((row) => ({ id: row.workspace_id.toLowerCase(), name: row.name, memberCount: row.member_count }));
}

/** The 409 answer that names the workspaces, so Settings can say what to do with each. */
export function workspaceHasMembersResponse(workspaces: readonly DeletionBlocker[]) {
  return privateJson(
    {
      error: {
        code: "workspace_has_members",
        message:
          "You own a workspace that other people use. Transfer it or remove its other members before deleting your account.",
        workspaces,
      },
    },
    409,
  );
}
