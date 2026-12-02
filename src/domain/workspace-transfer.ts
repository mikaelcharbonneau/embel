import { z } from "zod";
import { workspaceListSchema } from "./workspaces";

/** Transferring a workspace to one of its members (docs/workspaces.md, part 6). */
export const transferCandidateSchema = z.strictObject({
  userId: z.uuid(),
  email: z.string().max(320).nullable(),
  name: z.string().max(200).nullable(),
});
export type TransferCandidate = z.infer<typeof transferCandidateSchema>;

/** `GET /api/workspaces/[workspaceId]/transfer`: the members the owner can hand the workspace to. */
export const transferCandidatesResponseSchema = z.strictObject({ members: z.array(transferCandidateSchema).max(1000) });

export const transferInputSchema = z.strictObject({ newOwnerId: z.uuid() });

/** `POST /api/workspaces/[workspaceId]/transfer`. `freeAllowanceEnded`: it was its owner's first workspace, which
 * received the Free plan's monthly credits; it no longer does. */
export const transferResponseSchema = z.strictObject({
  workspaceId: z.uuid(),
  ownerId: z.uuid(),
  freeAllowanceEnded: z.boolean(),
  /** The person's workspaces afterwards (they are now a member of this one), for the session; null when they could
   * not be read right after the transfer (the browser then reads them itself). */
  workspaces: workspaceListSchema.nullable(),
});
export type TransferResponse = z.infer<typeof transferResponseSchema>;

/** How a member is named in the list: their name, else their email, else a neutral label. */
export const candidateLabel = (candidate: Pick<TransferCandidate, "name" | "email">) =>
  candidate.name?.trim() || candidate.email?.trim() || "A member";

/** A workspace the person owns that other people belong to: account deletion waits until it is transferred or its
 * other members are removed (owner decision, December 1). */
export const deletionBlockerSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(80),
  memberCount: z.number().int().min(2),
});
export type DeletionBlocker = z.infer<typeof deletionBlockerSchema>;

/** `GET /api/account/deletion`, and the `workspaces` of a 409 `workspace_has_members` answer to its `POST`. */
export const deletionBlockersResponseSchema = z.strictObject({ workspaces: z.array(deletionBlockerSchema).max(100) });
