// Workspaces, part 5 (docs/workspace-invitations.md): functions of
// supabase/migrations/20261202130000_workspace_invitations.sql where auth.uid() deliberately
// means the signed-in PERSON. The workspace always comes from the argument or the invitation
// and is checked with fluid_private.my_workspace_role. tests/database/workspace-scan.test.ts
// reads this list; the generator of part 2 ignores this directory.
export const personFunctions = {
  "public.invite_workspace_member(uuid,text,text)": "records who sent the invitation (invited_by)",
  "public.create_workspace_invite_link(uuid,text)": "records who made the link (invited_by)",
  "public.leave_workspace(uuid)": "the person leaving removes their own membership",
  "public.accept_workspace_invitation(text)":
    "the person joining: their membership, their confirmed email for an email invitation, their current workspace",
};

// Only the workspace's owner may call these: a member is refused exactly like an outsider
// ("not found"). Listing the members and leaving are for every member and are not here.
export const ownerOnlyFunctions = {
  "public.list_workspace_invitations(uuid)": "the owner manages invitations",
  "public.invite_workspace_member(uuid,text,text)": "the owner invites",
  "public.create_workspace_invite_link(uuid,text)": "the owner makes or replaces the invite link",
  "public.revoke_workspace_invitation(uuid,uuid)": "the owner cancels invitations",
  "public.remove_workspace_member(uuid,uuid)": "the owner removes members",
};

// Any member but the owner: the owner is refused (they transfer the workspace first).
export const memberOnlyFunctions = {
  "public.leave_workspace(uuid)": "the owner must transfer first",
};
