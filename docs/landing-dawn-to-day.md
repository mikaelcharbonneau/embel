# Landing page, version "Dawn to day"

One of five versions of the public landing page that the owner asked to compare (December 24, 2026). It is at
`/landing/dawn-to-day`; nothing in the app links to it, and search engines are asked to leave it out.

## The idea

One visit is one morning. The page starts at five in the dark, where every flower on a farm is shut and has the same
colour, and ends at noon with all of them open. Each flower is the Embel mark: eight squares around an empty middle.
Everything in the landscape is made of squares except the sun.

## The options it uses

From the "Landing page chooser". Different from the owner's own picks wherever the direction allowed it.

| Construction | Pick |
| --- | --- |
| Header | C, a list of the sections: here each has a time, and the current one is a running clock |
| Hero and main button | D, words only, and C, a sentence to complete |
| After the hero | No proof strip. Problem B, the visitor's own questions |
| How it works | B, steps on the left and one large picture that stays |
| Features | B, full rows that swap sides, with real files |
| Examples | A, what went in beside what came out |
| Price, questions | B, one starting price and a link; A, heading left and questions right |
| Closing, footer | A, one line and the button; B, a few links and a large name |
| Left out | Numbers, customer quotes, cases, comparison, integrations |

Design: direction H; one narrow serif (Roboto Serif at half its width) with Instrument Sans; headings in two tones; navy
and cream that swap at sunrise; sharp corners; no cards; the day moves only with the scroll.

## How it works

- `src/components/landing/dawn-to-day/day.ts` turns the scroll position into an hour and a place for the camera.
- `scene/light.ts` says what the sky, the sun and the air look like at every hour. The colour of the words, the
  browser's bar and both canvases read it, so they agree.
- `scene/field.ts` plants the farm (always the same one) in a worker; `scene/renderer.ts` draws it with WebGL 2. The sky
  is behind the words and the farm in front of them. It draws only while something moves, and for 3.5 seconds of wind after.
- `scene/pace.ts` watches the time per frame. A computer that can't keep up gets less detail, and if that doesn't help,
  the still version: the same hills as a picture at the bottom of a sky that still changes. That version also shows
  without WebGL 2, and by night without scripts. With reduced motion the camera stays in one place and only the light changes.
- "Start my brand" opens Home with the sentence in the prompt box, signed in or not (`start.tsx`).
- `AppShell` leaves the sidebar out for everything under `/landing`.

## Where the pictures come from

All in `public/landing/dawn-to-day/`. Everything shown as a result was made with Embel. No picture was generated for this page.

- `tidewild-look-*`, `orchard-lane`, `kestrel`: direction boards from `design-audit/seed/showcase/`, as generated.
- `step-*`: the app itself, on the local stack, with the Tidewild sample brand. Its strategy, voice and slogan texts and
  48 of its 49 names were written by the live models on December 24. The name "Tidewild Hot Sauce" was written for the sample.
- `tidewild-banner`, `-post`, `-profile`, `-logo-reversed`, `-guidelines`: from the brand kit the app made for that brand.
- `land-day`, `land-night`: still pictures of the page's own landscape.

## Before it becomes the public page

- Orchard Lane Cider, Kestrel Analytics and Tidewild Hot Sauce are invented names that nobody has checked against real
  companies. The Kestrel board contains a small LinkedIn icon.
- Not looked at in Safari or Firefox, or on a real phone.
