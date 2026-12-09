# The brand conversation's AI-chat behaviour

_December 9, 2026. Owner's choice from the options page (recommended set plus copy, retry and feedback)._

Embel's conversation behaves like the chat of ChatGPT or Claude, on the website, the iPhone and iPad app
and the Android app. The web parts are adapted from Vercel's AI Elements patterns (now part of shadcn/ui),
restyled with Embel's own CSS; Embel has no Tailwind.

| Behaviour | What the person sees | Where it lives |
|---|---|---|
| Shimmering status | Embel's working line ("Thinking…", "Looking for brands…") glows softly instead of a spinner. Reduced motion shows plain text. | `.e-shimmer` in `src/styles/conversation.css` |
| Thinking panel | While a reply is on its way: "Thinking" with a timer. Afterwards: "Thought for 12 seconds", folded, that opens to Embel's thoughts. | `src/components/workspace/thinking-panel.tsx`, `src/domain/thoughts.ts` |
| Message motion and smart scrolling | New messages slide in; the conversation follows new content unless the person scrolled up, when a "Jump to latest" button appears. | `src/components/workspace/conversation-scroll.tsx` |
| Word reveal | A reply that arrives while the conversation is open appears word by word. Replies already there when the page opens show at once. | `src/components/workspace/reply-reveal.tsx` |
| Copy, Try again, feedback | Under each of Embel's replies: copy its text, ask Embel again (the latest reply of the open step only, one credit), thumbs up or down. | `src/components/workspace/reply-actions.tsx` |

## Thoughts

Strategy requests ask OpenAI for reasoning summaries (`reasoning.summary: "auto"`). They are the model's own
summaries, never its raw reasoning. A run saves them as output `thoughts.<attempt>` (no cost of their own: their
tokens are in the reply's usage). The website reads them with the run (`GET /api/projects/{id}/generations`); the
apps get them in `GET /api/app/brands/{id}/conversation` (`thoughts`, `thoughtSeconds`). They are model text and
are always shown as plain text. Replies made before December 9, 2026 have none and show no panel.

## Feedback

`public.reply_feedback` keeps one rating per person and reply (migration `20261209120000_reply_feedback.sql`).
Each person reads only their own ratings; writes go through `public.set_reply_feedback`. The ratings are product
feedback for Embel's team. To read them, with the database owner login:

```sql
select rating, count(*) from public.reply_feedback group by rating;
```
