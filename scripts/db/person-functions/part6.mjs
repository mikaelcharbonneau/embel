// Workspaces, part 6 (docs/workspaces.md): functions where auth.uid() is the signed-in person.
// Each checks that person's membership itself (public.workspace_members) before acting.
export const personFunctions = {
  "public.request_brand_move(uuid,uuid)":
    "the person asking to move a brand: they must own its workspace and belong to the target",
  "public.get_brand_move(uuid)": "the person reading a brand's move: a member of the workspace it left or joined",
  "public.workspace_transfer_candidates(uuid)": "the owner listing the members they can hand the workspace to",
  "public.transfer_workspace_ownership(uuid,uuid)": "the owner handing the workspace over; they stay a member",
};

// Owner-only by the owner's decision: a member is refused exactly like an outsider.
export const ownerOnlyFunctions = {
  "public.request_brand_move(uuid,uuid)": "only the owner of a brand's workspace moves it",
  "public.workspace_transfer_candidates(uuid)": "only the owner transfers the workspace",
  "public.transfer_workspace_ownership(uuid,uuid)": "only the owner transfers the workspace",
};
