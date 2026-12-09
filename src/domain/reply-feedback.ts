import { z } from "zod";

/** A person's rating of one of Embel's replies in the brand conversation (docs/chat-feedback.md). */
export const replyRatingSchema = z.enum(["up", "down"]);
export type ReplyRating = z.infer<typeof replyRatingSchema>;

/** PUT /api/projects/{id}/reply-feedback: rate a reply (a guided turn) or clear its rating with null. */
export const replyFeedbackInputSchema = z.strictObject({ turnId: z.uuid(), rating: replyRatingSchema.nullable() });
export const replyFeedbackListSchema = z.strictObject({
  ratings: z.array(z.strictObject({ turnId: z.uuid(), rating: replyRatingSchema })).max(500),
});
export const replyFeedbackResponseSchema = z.strictObject({
  turnId: z.uuid(),
  rating: replyRatingSchema.nullable(),
});
