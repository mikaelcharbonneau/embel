# The Posters landing page

One of five landing pages the owner asked to compare (December 24, 2026), each built on different picks from his
"Landing page chooser". This one follows overall direction F, Posters: each section is one huge statement on a flat
color. It lives at `/landing/posters`, nothing in the app links to it, and search engines are told to skip it like the
rest of the app. If another version is chosen, delete `src/app/landing/posters`, `tests/client/landing-posters.test.tsx`,
`scripts/measure-poster-line.mjs`, this file, and the `/landing/` line in `app-shell.tsx`.

## The idea

The whole page is one request coming true. The first poster has the reply field inside its headline: BRING AN IDEA,
the idea, LEAVE WITH A BRAND. Every poster after it shows what happened to one idea, "Socks that come in threes", until
it leaves in a shopping bag as The Third Wheel.

Picks, by the chooser's letters:

- **Construction:** header C (here a bar along the bottom with a square for each poster), hero D with the field as its
  button, problem B (Skip the homework), how it works and examples together as one request that unfolds (C), features B,
  security A and FAQ A in one poster, pricing B, closing A, footer B, section heads B. No proof numbers, quotes,
  integrations or use cases, because Embel has no customers yet and we don't invent any.
- **Design:** wall-to-wall posters in alternating flat colors, one typeface in capitals that fill the width, objects
  printed in one black ink in dots, square corners, no icons, no cards, hard cuts instead of fades, a cheeky tone.

## What is real

- **Made with Embel, in the app, from one sentence** (run on a local copy on December 24): the competitor question, the
  three positions, the 100 names and The Third Wheel's place in that list, the slogan, the six logos, the change to the
  logo, and the names and palettes of the three directions. The sentence was "Socks that come in threes. One always goes
  missing in the wash, so every set has a spare that matches. Bright, thick everyday socks for adults, sold online, a
  little funny."
- **The three direction boards** came out of the same step with one correction the live app does not have yet: the logo
  was put on white before it was sent. As the app is today, a dark logo on a transparent background reaches the image
  model as if on black, and the boards show a different logo. Fix that (`boardImages` in
  `src/server/engine/identity-run.ts`) before this page claims it in public.
- **The app close-up** is Embel's own question. The names, sites and icons of the real companies in it are covered.
- **Not made by the app:** the legs, the shopping bag and the printed objects (paper ball, binoculars, tiptoe foot,
  stamp, telephone, pencil) were made for this page with the image model the app uses, `gpt-image-2.6-sunburst`. The
  shopping bag is an illustration; Embel does not make bags or products.
- **Tidewild Hot Sauce, Kestrel Analytics and Orchard Lane Cider** are boards Embel drew, from
  `design-audit/seed/showcase`. Their names were written for the examples, so the page says Embel drew their looks.
- **The Third Wheel is an example, not a cleared name.** One web search found no sock brand using it. That is not a
  trademark check.
- Prices, monthly credits and "uses 19" come from `src/domain/billing.ts` and `src/domain/step-credits.ts`. The answers
  under Go on, ask repeat the help, terms and privacy pages; change them together.

## How the headlines fill the page

Each poster is a CSS container and each line is sized from the poster's width, so its letters touch both edges at any
window size. That needs three numbers per line, kept in `content.ts`: the letter `width` (Archivo's width axis, 62 to
125), `ink` (how wide the printed letters are, in em) and `left` (the space before the first letter, in em). To change a
headline, start the app locally and measure the new line:

```
node scripts/measure-poster-line.mjs "BRING AN IDEA." 62
node scripts/measure-poster-line.mjs "PARACHUTE." --ink 6.41
```

The first form measures a line at a chosen letter width. The second finds the letter width that gives a wanted length,
which is how all the names in the CALL IT poster end at the same edge.

- A narrower width makes a taller line. Long lines need about 62 to 80, short words 100 to 125.
- Headlines break differently on phones (`…Narrow` lines, under 700 px).
- When an object replaces a letter, the letter stays in the line, transparent, and the object is placed over it in em.
- The idea in the first poster is measured while it is typed (`fit-idea.ts`): wide letters first, then narrower, then
  smaller, then several lines.

## How it leaves the page

- Start, and Enter in the field, keep the idea in this browser's storage and open Home with it in the box
  (`start-brand.ts`). It is never put in the address. Signed-out people keep it through sign-up.
- Links to the rest of Embel load the next page in full (`app-link.tsx`). The app shell shows `/landing/` pages without
  the sidebar and without asking for the account.

## Motion

A few moments, all in hard steps like cut paper: the cursor in the empty field blinks four times, the legs take a step
when the page opens and walk off after Start, the name line cuts through nine other names once before it stops on The
Third Wheel, and a torn-off idea drops. With reduced motion none of them play and the page shows its end state.

## Checked, and not checked

Checked in Chromium at 320, 360, 390, 700, 820, 844 by 390, 1100, 1280, 1440, 1920 and 2560 px wide: no sideways
scrolling, text contrast of 4.9 or more, every control reachable by keyboard with a visible ring and clear of the bar.
Not checked: Safari, Firefox and real phones.
