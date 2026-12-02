// Workspaces, part 3 (supabase/migrations/20261202110000_workspaces_switcher.sql): functions where
// auth.uid() deliberately means the signed-in person. See README.md in this directory.

export const personFunctions = {
  "public.list_my_workspaces()": "lists the workspaces the signed-in person belongs to",
  "public.current_workspace(uuid)": "the workspace the signed-in person works in, among their memberships",
  "public.set_current_workspace(uuid)": "remembers the signed-in person's choice in their own profile",
  "public.create_workspace(text)": "the signed-in person creates the workspace and becomes its owner",
  "public.request_workspace_deletion(uuid)": "only the signed-in owner may delete their workspace",
  "fluid_private.my_workspace_role(uuid,boolean)": "the signed-in person's own membership of a workspace",
};

// Only the workspace's owner may call these: a member is refused exactly like an outsider.
export const ownerOnlyFunctions = {
  "public.rename_workspace(uuid,text)": "owner decision: the owner renames the workspace",
  "public.request_workspace_deletion(uuid)": "owner decision: the owner deletes the workspace",
};
