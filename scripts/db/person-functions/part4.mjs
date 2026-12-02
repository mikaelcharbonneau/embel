// Workspaces, part 4 (supabase/migrations/20261202120000_workspace_billing.sql): billing per workspace.
// None of part 4's functions uses auth.uid(); billing is the workspace's. See README.md in this directory.

/** Functions only a workspace's owner may call: a member is refused exactly like an outsider. */
export const ownerOnlyFunctions = {
  "public.authorize_workspace_billing(uuid)":
    "only the owner manages billing (Checkout and the portal); the server answers a member 403 workspace_owner_required",
};
