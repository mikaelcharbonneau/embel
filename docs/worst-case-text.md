# Worst-case text

December 9, 2026. Every screen was designed against kind data: "Northloaf", a one-line brief, 30 credits. This is the
record of what happened when the app was given the longest and oddest text it accepts, what was fixed, and the rules
that keep new screens from breaking the same way. The native apps follow the same rules (see "Native apps").

## What the app accepts

| Text | Limit | Where it is set |
| --- | --- | --- |
| Project name | 160 characters | `src/components/workspace/project-rename-dialog.tsx` (`MAX_NAME_LENGTH`) |
| Brand name (written by Embel, or your own) | 160 characters | `src/domain/naming.ts` (`MAX_NAME_LENGTH`) |
| Workspace name | 80 characters | `src/components/workspaces/workspace-settings-panel.tsx`, `create-workspace-dialog.tsx` |
| Your name (Settings) | 100 characters | `src/components/workspace/account-profile-editor.tsx` |
| Custom style name | 60 characters | `src/domain/custom-styles.ts` (`STYLE_NAME_MAX_LENGTH`) |
| Brief | 12,000 characters | `src/components/workspace/conversation-composer.tsx` |
| Email address | 320 characters | sign-in forms |

## Rules

1. **A column may be narrower than its widest child.** `display: grid` with no columns makes one `auto` column, and an
   `auto` column grows to its longest word, pushing the whole block out of its parent. Write
   `grid-template-columns: minmax(0, 1fr)`. `e-stack` and `e-menu` now do. A flex child that holds text needs
   `min-width: 0`.
2. **A long word breaks.** `body` has `overflow-wrap: break-word`, so a pasted address or a 50-letter compound name
   breaks instead of running out of its box. Inside a flex or grid item that must shrink, use
   `overflow-wrap: anywhere` (only `anywhere` lets the item itself get narrower).
3. **Decide per field: wrap, clamp or cut.** A name shown alone wraps (the brand kit's title, the Name answer). A name in
   a card or a heading beside a button is clamped to two or three lines. A name inside a sentence ("Delete “…”?") is
   cut to 60 characters with `shortened()`. Numbers, dates and credits are never cut.
4. **Whatever is cut can still be read.** A clamped or cut name carries the whole name in `title`, and is shown whole
   somewhere one click away.
5. **Type never shrinks below 11 px to make something fit.** Name tiles used to shrink a long name to 3 px. A name that
   cannot fit (`nameIsLong` in `src/components/naming/name-style.tsx`) stops at a floor, may break inside a word, and
   shows its first three lines.
6. **Counts use `counted()`** (`src/components/ui/text.ts`): "1 credit", "1,284 credits". No sentence prints a number
   next to a fixed plural.
7. **Initials use `initials()`** (same file): first and last name, suffixes ("III", "Jr.") and emoji skipped.

## What broke (web)

The worst-case data: project names of 160 characters, one 51-letter word, two letters, an emoji, a web address, Arabic,
Chinese, and raw `<b>` markup; an 80-character workspace name; the name "Christopher Alexander Montgomery-Oberhauser-
Wettstein III"; a 700-character brief with a 150-character address; a brand named
"Donaudampfschifffahrtsgesellschaftskapitänsbäckerei Wiśniewska-Kowalczyk & Söhne, Montréal" taken through the whole
journey; and balances of 0, 1 and 12,840 credits. Checked at 320, 390, 720 (the same as 200% zoom on a laptop), 1440 and
1920 px.

| # | Severity | Where | Worst-case value | What happened | Fix |
| --- | --- | --- | --- | --- | --- |
| 1 | Broken | Conversation beside a results panel, 1280 px and up | Demo data was enough: the folded "Naming choices" line | The conversation's column grew to its longest line and every message ran under the panel, cut mid-sentence | `minmax(0, 1fr)` on the thread (`src/styles/conversation.css:1179`) |
| 2 | Broken | Name tiles | A 51-letter word as your own name | Type shrank to 5 px on desktop and 2.6 px on a phone | Floor of 11 px, the word may break, three lines, whole name in the tooltip (`name-style.tsx:279`, `name-style.module.css:32`) |
| 3 | Broken | Names, "Add your own name" | Any name, once 100 names exist | The added name landed last, behind "Show 40 more names": adding looked like nothing happened | Your own names are shown first; styles are still dealt in creation order (`project-naming-workspace.tsx:165`) |
| 4 | Broken | Folded answers on a phone | The long brand name | The answer's badge and the Name line ran past the card and the chat scrolled sideways | Badge keeps to its line and breaks (`conversation.css:876`); `e-stack` column (`components.css:72`) |
| 5 | Broken | Library, phone | The long brand name | Heading ran off the screen and took "Open project" with it | One shrinkable column, two-line clamp, tooltip (`src/styles/assets.css:41`) |
| 6 | Broken | Brand kit, 320 px | Demo data was enough | The page was 53 px wider than the screen: title and Download button cut | `minmax(0, 1fr)` on the page (`brand-assets.module.css:5`) |
| 7 | Ugly | Workspace menu | 80-character workspace name | Row cut with no ellipsis, the tick pushed out of view | Rows end in an ellipsis, icon and tick stay, tooltip (`menu.tsx:216`, `components.css:331`) |
| 8 | Ugly | Delete, Restore and Move dialogs; "moved to Deleted projects" notices | 160-character project name | The title was ten lines long on a phone | `shortened()` (`project-card-actions.tsx:179`, `brand-move-dialog.tsx:114`, `projects-workspace.tsx:170`, `home-recent-brands.tsx:116`, `styles-gallery.tsx:327`) |
| 9 | Ugly | Sidebar account | "… Montgomery-Oberhauser-Wettstein III" | Initials read "CI" | `initials()` (`src/components/ui/text.ts`, used in `app-shell.tsx`) |
| 10 | Ugly | Sidebar, Home, account menu, Library, names | A count of 1 | "1 credits left", "Show 1 more names", "1 assets loaded", "1 of 1 results" | `counted()` (`app-sidebar.tsx:308`, `app-shell.tsx:267`, `home-examples.tsx:77`, `naming-feed-results.tsx:98`, `assets-workspace.tsx:395`, `name-domains.tsx:258`) |
| 11 | Ugly | Home's recent projects at 720 px | Demo data was enough | The next step was cut after a few letters ("Compare 3 d") | It drops under the four steps (`project-card.module.css:67`) |
| 12 | Ugly | Settings, Usage, 320 px | Demo data was enough | "Tokens used" ran out of the card | The heading wraps (`src/styles/recorded-usage.css:38`) |
| 13 | Fragile | Workspace switcher | 80-character workspace name | Cut with an ellipsis and no way to read it | Tooltip (`workspace-switcher.tsx:67`) |
| 14 | Fragile | Every stack and menu | Any long word | One `auto` column | `e-stack`, `e-menu` (`components.css:72`, `:331`) |
| 15 | Fragile | Everywhere | Any word longer than its line | Ran out of its box | `overflow-wrap: break-word` on `body` (`components.css:43`) |

## What held up

- Project cards: names clamp to two lines with the whole name in the tooltip; emoji, Arabic (set right to left),
  Chinese and a two-letter name all read correctly; raw `<b>` and `&amp;` are shown as typed, never as markup.
- The rename dialog, Settings fields and the Create workspace dialog with text at their limits.
- The brand kit's title, the brand board, the kit's file names and the downloads with the 90-character brand name.
- A 700-character brief in the conversation, with its long address.
- Empty states: no matching projects, no matching files, no deleted projects, with a long search.
- 0, 1 and 12,840 credits in the sidebar, the icon strip, the account menu and Plans.
- No page scrolls sideways at 320 px after the fixes. The tab bars of the brand kit and of the Inspiration gallery
  scroll sideways inside themselves there, as designed.

## Left alone

- A project card with no logo yet shows the start of its brief, four lines at most; on Home at 720 px the fourth line
  is cut by the picture area. The brief is one click away.
- The avatar in Settings' Members list shows one initial, the sidebar two. Not a break.
- Right-to-left text is aligned correctly but the app itself is not mirrored. There is no right-to-left version.
- Member names and emails beside role and Remove buttons could only be checked with one member (the Free plan).

## How to check again

The scripts are scratch files, not in the repository; the method is what matters.

1. Start the local app (`docs/journey-tests.md`) and sign in as the throwaway account.
2. Put worst-case text in through the app's own forms, never by editing a component: rename projects, the workspace
   and yourself; run the journey test's steps with a long brief and add a long name of your own on the Names step.
3. Photograph every screen at 320, 390, 720, 1440 and 1920 px and, in the page, list: `scrollWidth > clientWidth` on
   the document and on any horizontal scroller; text whose box is wider than the nearest ancestor with
   `overflow: hidden`; text with an ellipsis or a line clamp and no `title`.
4. Look at the pictures. The list finds most breaks; only looking finds type at 3 px.

## Native apps

The iPhone, iPad and Android apps follow the same seven rules. Their pass is recorded in each repository's pull
request ("Worst-case text").
