import "server-only";
import { z } from "zod";
import { replyRatingSchema, type ReplyRating } from "@/domain/reply-feedback";
import type { AuthenticatedContext } from "@/server/auth/context";
import { ApiError } from "@/server/http/errors";

// Thumbs up or down on Embel's replies (supabase/migrations/20261209120000_reply_feedback.sql).
// Each person sees only their own ratings; the database function checks the brand and the turn.

/** This person's ratings on a brand's replies, by turn id. */
export async function replyFeedback(auth: AuthenticatedContext, projectId: string): Promise<Map<string, ReplyRating>> {
  const { data, error } = await auth.client
    .from("reply_feedback")
    .select("turn_id,rating")
    .eq("project_id", projectId)
    .eq("person_id", auth.userId)
    .limit(500);
  if (error) throw new ApiError("integration_unavailable");
  const rows = z.array(z.object({ turn_id: z.uuid(), rating: replyRatingSchema })).safeParse(data ?? []);
  if (!rows.success) throw new ApiError("integration_unavailable");
  return new Map(rows.data.map((row) => [row.turn_id, row.rating]));
}

/** Saves or clears this person's rating of one reply. */
export async function setReplyFeedback(
  auth: AuthenticatedContext,
  projectId: string,
  turnId: string,
  rating: ReplyRating | null,
): Promise<ReplyRating | null> {
  const { data, error } = await auth.client.rpc("set_reply_feedback", {
    p_project_id: projectId,
    p_turn_id: turnId,
    p_rating: rating,
  });
  if (error) {
    const code = String(error.code);
    if (code === "P0002" || code === "42501") throw new ApiError("not_found");
    if (code === "22023") throw new ApiError("invalid_input");
    throw new ApiError("integration_unavailable");
  }
  const saved = replyRatingSchema.nullable().safeParse(data ?? null);
  if (!saved.success) throw new ApiError("integration_unavailable");
  return saved.data;
}
