import { z } from "zod";

/** The workspace a browser request acts in. Brand routes ignore it: they act in the brand's own workspace. */
export const WORKSPACE_HEADER = "X-Embel-Workspace";

/** How many workspaces one person may own (docs/workspaces.md). The database enforces it. */
export const MAX_OWNED_WORKSPACES = 5;

/** Names follow the database rule `workspaces_name_check`: 1 to 80 characters, no surrounding spaces, no control
 * characters. Typed names are trimmed first. */
export const workspaceNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((value) => !/\p{Cc}/u.test(value), "Remove line breaks and other control characters.");

export const workspaceRoleSchema = z.enum(["owner", "member"]);

/** One row of `public.list_my_workspaces()`, as the API answers it. `first` is the workspace that receives the Free
 * plan's monthly credits; it can only be deleted together with its owner's account. */
export const workspaceSummarySchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(80),
  role: workspaceRoleSchema,
  first: z.boolean(),
  memberCount: z.number().int().positive(),
});
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

export const workspaceListSchema = z.array(workspaceSummarySchema).max(100);

/** `GET /api/workspaces`, also part of `GET /api/session`. */
export const workspacesResponseSchema = z.strictObject({
  workspaceId: z.uuid(),
  workspaces: workspaceListSchema,
});

export const createWorkspaceInputSchema = z.strictObject({ name: workspaceNameSchema });
export const renameWorkspaceInputSchema = z.strictObject({ name: workspaceNameSchema });
export const switchWorkspaceInputSchema = z.strictObject({ workspaceId: z.uuid() });

/** A created or renamed workspace, with the list as it now stands. */
export const workspaceResponseSchema = z.strictObject({
  workspace: workspaceSummarySchema,
  workspaceId: z.uuid(),
  workspaces: workspaceListSchema,
});

/** After a deletion: the workspace the person is now in, and the list without the deleted one. */
export const workspaceDeletionResponseSchema = z.strictObject({
  deleted: z.uuid(),
  workspaceId: z.uuid(),
  workspaces: workspaceListSchema,
});

/** The initial shown for a workspace in the switcher: its first letter or digit, else its first character. */
export function workspaceInitial(name: string) {
  const letter = /[\p{L}\p{N}]/u.exec(name)?.[0] ?? [...name.trim()][0] ?? "W";
  return letter.toLocaleUpperCase();
}
