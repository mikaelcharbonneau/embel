// Chat feedback (supabase/migrations/20261209120000_chat_feedback_and_thoughts.sql,
// docs/chat-feedback.md): thumbs up or down on Embel's replies. The brand's workspace owns each
// rating (so a moved or deleted brand takes its ratings along), and each rating is one person's.
export const workspaceTables = ["public.reply_feedback"];
export const personFunctions = {
  "public.set_reply_feedback(uuid,uuid,text)":
    "the person's own rating of a reply, on a brand of a workspace they belong to",
};
export const personPolicies = {
  "public.reply_feedback reply_feedback_own_read": "each person reads only their own ratings",
};
