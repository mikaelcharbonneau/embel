# Landing page, version "Quiet gallery"

The public landing page that follows the owner's own picks (December 24, 2026). It was one of five versions to compare;
the pull requests of the other four were closed that evening. It is at `/landing/quiet-gallery`; nothing in the app links
to it, search engines are asked to leave it out, and Home at `/` is unchanged.

## The idea

A white page that stays out of the way of its pictures. It follows one sentence, "A tea for people who sleep badly.",
from the first screen to the finished files: the app in the hero, the five steps and the comparison are all the same
brand, Quettle. The page ends on the examples' objects before they had a brand, blank and white, above the field.

## The picks

From the "Landing page chooser" (saved versions 23 and 26), all of them and nothing else.

| Construction | Pick |
| --- | --- |
| Order | Header, hero, examples, how it works, features, comparison, pricing, FAQ, closing, footer |
| Header | A few links and one button |
| Hero and main button | Centered text, the product below with tabs; a field to type in |
| Examples | Large results, with the request as caption |
| How it works | One line down the page |
| Features | Cards of uneven size with simplified pieces of the app; integrations as one of the cards |
| Comparison | The same request, two answers |
| Pricing, FAQ | Plans on the page; all answers visible, security among them |
| Closing, footer | The field again; a few links and a large name |
| Left out | First proof, problem, use cases, numbers, customer quotes |

Design: direction "Quiet gallery", black on white, one typeface (Schibsted Grotesk), headlines of 40 px in a lot of space,
a loose grid, 128 px between sections and nothing else, still lifes untouched, the app's window on a picture, words
instead of icons, buttons as words with an arrow, no cards, sharp corners, almost no motion, the footer's name cut by the
page. The tone is calm and sure: sentences under eight words.

## How it works

Everything is in `src/components/landing/quiet-gallery/`.

- `words.ts` holds every word. `tests/client/landing-quiet-gallery.test.tsx` checks the length of the sentences and that
  prices, credits, members and whole brands a month equal what the app charges.
- `idea.tsx` is the field, in the hero and the closing, with one shared text. Begin keeps the sentence in the browser with
  the draft Home already uses for an unsent prompt (`keep-idea.ts`) and opens sign-up over the page; the sentence is in
  Home's prompt box after signing up or in. The page sends nothing to an AI model.
- `product-tabs.tsx` holds the four app screens. All are in the page from the start, so a tab is one cut.
- `chat-figure.tsx` cuts the AI chat's reply level with the board beside it, until someone asks for the rest.
- `quiet-gallery.module.css` has one breakpoint, 800 px, and a second one for the FAQ's columns at 1,000 px.
- Pictures are served at quality 95 (`images.qualities` in `next.config.ts`). At 75, soft light on a plain set breaks
  into blocks.
- `AppShell` leaves the sidebar out for everything under `/landing`.

## Where the pictures come from

**The brands are real Embel results for invented companies.** On December 24, 2026 the whole journey ran seven times on the
local stack with the live models. One sentence was typed each time, and Claude made the choices a customer would make.
Names, slogans, logos, directions and files are what Embel gave back, not edited.

| Sentence | Name | Slogan |
| --- | --- | --- |
| A tea for people who sleep badly. | Quettle | Tomorrow can wait. |
| A swim school for adults who never learned. | Raft | Learn to swim. No apology needed. |
| A repair van for bicycles that comes to your door. | Patch | Your doorstep. Our workshop. |
| Soap made from used coffee grounds. | Regrind | Used grounds. Useful soap. |
| A plant shop for dark apartments. | Dimble | Meet your light. Then your plant. |
| An app that reads recipes aloud while you cook. | Whisken | You cook. We'll read. |
| A small bookshop that only opens at night. | Nightshelf | A quieter kind of night out. |

- `app-*`: the app itself with the Quettle brand, as each of the four steps first shows it.
- `quettle-board`, `regrind-direction-*`: the brand board from the downloaded files, and the three directions as generated.
- The photographs are staged and the page says so. They were made for it with the app's own image model
  (`gpt-image-2.6-sunburst`, high quality) from the real logo files: one object, a two-color set, soft light from one side.
- `plan-*`: one book for each whole brand a month a plan's credits cover (1, 7 and 26, counted). New credits need new pictures.

**The comparison was run once.** On the same day, "Make a brand for this idea: A tea for people who sleep badly." went to
OpenAI's `chat-latest` (its changelog: the latest model in ChatGPT) through the API, with no other instructions. The first
reply is in `chat-reply-text.ts`, whole. It has an idea of its own called "Tomorrow Can Wait", the same words as Quettle's
slogan; that is chance, and it stays. When the page is updated, ask again and replace the reply with its date.

## Before it becomes the public page

- **Names.** A web search found no company in the same business with the same name, but nobody searched trademark registers.
  Whisken comes close to other recipe apps (Whisk, now Samsung Food, and Whiskely).
- **AI models.** "Your choice of AI" shows the two models that are switched on (`docs/ai-models.md`). Change it with them.
- **The app's look.** The four screens show the app of December 24. Capture them again after a redesign.
- **The front page.** To show the page at `/` to people who aren't signed in, rewrite `/` in `src/proxy.ts` when a request
  has no Supabase session cookie.
- **Search engines.** The root layout asks them to leave out every page, so removing `robots` from this page isn't enough:
  set it to `{ index: true, follow: true }`, and add the page's one address as `alternates.canonical`.
- Not looked at in Safari or Firefox, or on a real phone.
