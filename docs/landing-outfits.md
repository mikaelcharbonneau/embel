# Landing page "A new outfit each time"

The page at `/welcome` (December 24, 2026). It is one of five landing pages built to be compared, each from a different
set of picks in the owner's "Landing page chooser". Nothing links to it yet, `/` still opens the app's Home, and like the
rest of the site it asks search engines not to list it.

## The idea

A brand tool shouldn't dress its own page in one look and say it can make any. So Embel's own voice stays neutral (Hanken
Grotesk, black, white and light gray), and every section wears a brand that was made with Embel: its two colors and its
headline typeface, with a sewn-in label that says whose they are. The words follow the same idea: dressing, trying on,
alterations, care labels, a fitting room.

## The picks

- **Construction:** a list of sections at the side; text left and result right in the first screen; one request and its
  result; one "Start free" button; the problem as five jobs to hand over; steps beside one large picture; features in
  full rows; examples as request and result; without and with Embel; one starting price and a link; questions on the
  right; one line to close; a footer by topic.
- **Design:** "A new outfit each time"; wall to wall with 8 px between the pieces; full screens, then empty ones; a new
  color for every section; two-tone headlines; the artwork itself, cut out; flat shapes; one piece of the product, very
  close; separate blocks as navigation; a sentence to complete; an arrow in a circle; solid cards; square pictures and
  round buttons; hard cuts that take turns and stop; a dry tone; a name built from five brands' letters.

## How it is built

- `src/app/welcome/page.tsx` and `src/components/landing/`. The page is outside the app's shell: `PUBLIC_PAGES` in
  `app-shell.tsx` returns it as is, so it has no sidebar and never asks who is signed in.
- `looks.ts` holds the nine looks: the colors and typefaces printed on each board, and how they combine. `wear(id)` turns
  one into the custom properties a section draws with. `tests/client/landing-looks.test.ts` checks that every pair of
  colors is readable; run it after changing a color.
- `idea.ts` is the sentence on the first screen. The three businesses Embel has already dressed have nine looks between
  them. Any other words undress the page: white, and Arial. A sentence the visitor changed is kept in their browser
  (`carry-idea.ts`, the same draft Home uses) and is waiting on Home after they sign up. Nothing is sent before that.
- The Names section uses the app's own name styles (`naming/name-style.tsx`), so a typed name looks as it would in Embel.
- Motion: the first screen changes three times, once every 1.2 seconds, then rests. Its sentence always has the same four
  lines and room for the longest of the three, so nothing around the words moves. The five job cards get dressed once.
  Both stop for reduced motion; the first also stops as soon as the visitor touches the page or scrolls away.

## The pictures

Everything shown as made with Embel was made with Embel (`design-audit/seed/showcase`, and two downloads built from it
with `src/features/brand-assets`). `design-assets/tools/landing-images.mjs` prepares them; see
[the asset list](../design-assets/manifest.md).

- The three businesses, their names, slogans and requests were written for the examples. The page says the businesses are
  made up. The names have not been checked against real companies.
- Kestrel's boards show a different logo from the one in "Logo changes". That is how they came out in November: a dark
  logo on a transparent background reached the image model as if on black.

## Before it becomes the real landing page

- Decide where it lives (`/` for people who are signed out, or its own address) and let search engines list it.
- Answers in `copy.ts` repeat facts from Help, Plans and the Terms. Change them together.
- Check the three invented names against real companies.
- Two of Kestrel's boards ("Precision at altitude" and "Confident enterprise") show AI-made people. The November image
  audit preferred boards without faces for Home; decide whether that also holds here.
- The root layout loads the app shell's code on this page too, although nothing of it shows. A root layout of its own
  would make the page lighter.
- Look at it in Safari and on real phones; so far it has only been checked in Chrome, at phone sizes.
