import { z } from "zod";

/** Moving a brand to another workspace (docs/workspaces.md, part 6). */
export const brandMoveStateSchema = z.enum(["copying", "moved", "completed", "cancelling", "cancelled"]);
export type BrandMoveState = z.infer<typeof brandMoveStateSchema>;

/** Why a move was cancelled before the brand changed workspace (`fluid_private.brand_moves.reason`). */
export const brandMoveReasonSchema = z.string().regex(/^[a-z_]{1,64}$/u);

/** One move, as `fluid_private.brand_move_json` writes it. */
export const brandMoveSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  sourceWorkspaceId: z.uuid(),
  targetWorkspaceId: z.uuid(),
  sourceWorkspaceName: z.string().max(80).nullable(),
  targetWorkspaceName: z.string().max(80).nullable(),
  state: brandMoveStateSchema,
  reason: brandMoveReasonSchema.nullable(),
  filesCopied: z.number().int().nonnegative(),
  filesRemoved: z.number().int().nonnegative(),
  requestedAt: z.string(),
  movedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type BrandMove = z.infer<typeof brandMoveSchema>;

export const brandMoveInputSchema = z.strictObject({ targetWorkspaceId: z.uuid() });

/** `GET` and `POST /api/projects/[projectId]/move`: the brand's latest move, or null. */
export const brandMoveResponseSchema = z.strictObject({ move: brandMoveSchema.nullable() });

/** Whether the brand now belongs to the target workspace. From "moved" on, it does: only old files remain to delete. */
export const brandMoveLanded = (move: Pick<BrandMove, "state">) => move.state === "moved" || move.state === "completed";

/** What the person is told when a move was cancelled before the brand changed workspace. */
export function brandMoveCancelledMessage(reason: string | null): string {
  switch (reason) {
    case "brand_busy":
      return "A step started on this brand while it was being moved, so it stayed where it was. Try again once the step finishes.";
    case "brand_deleted":
      return "This brand was moved to the trash, so it stayed where it was.";
    case "brand_linked_names":
      return "This brand has names copied from or to another brand, so it stayed where it was.";
    case "not_owner":
    case "target_unavailable":
      return "You no longer have access needed for this move, so the brand stayed where it was.";
    case "move_conflict":
      return "The other workspace already has records that clash with this brand’s, so it stayed where it was.";
    default:
      return "The brand changed while it was being moved, so it stayed where it was. Try again.";
  }
}
