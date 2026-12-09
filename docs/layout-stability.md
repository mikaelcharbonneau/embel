# Layout stability

December 9, 2026. A page should be laid out once. Content that moves when the person did nothing (a button
that slides down as data arrives, a sidebar that narrows a second after the page appears) makes people tap
the wrong thing. This document says how the app avoids that, what is still open, and how to measure it.

The rule for new work: **know the final layout before the content arrives.** Reserve the space, give the
placeholder the size of what replaces it, or wait in a state that does not look like a different answer.
Never hide, fade or delay content to cover a jump.

## What the app does

### The shell knows the returning visitor before it paints

The server renders every page for nobody in particular: sidebar expanded, no account. The account is only
known in the browser, after the page runs. Three small memories in `localStorage` bridge that gap, and one
inline script applies them while the HTML is still being read (`src/components/workspace/shell-hints.tsx`).
The script is the first child of the sidebar, so nothing of the sidebar or the page beside it can be painted
before it has run, however slowly the HTML arrives.

| Key             | Says                                                             | Effect before first paint                                                           |
| --------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `embel.account` | Someone was signed in here last time                             | `html[data-account]`: the sidebar keeps room for the workspace switcher and its foot |
| `embel.sidebar` | The person collapsed the sidebar                                 | The sidebar starts collapsed                                                        |
| `embel.panels`  | The brands whose side panel was open (and `kit:<id>`, see below) | A remembered conversation starts with the narrow sidebar                            |

Each is a memory of the layout, never a statement about access. The account check still decides what is
shown; signing out clears `embel.account` and `embel.panels`. A first visit in a new browser has no
memories and still moves once, when the account arrives.

`html[data-account]` is also available to pages: `plans.css` uses it to keep the "For workspace" line and
the taller summary card in place while the account is checked (`.plans-account-only`).

### The conversation remembers its panel, and never guesses on a clock

A brand's conversation shows either a centred column (a question) or the conversation with a results panel
beside it; while the panel is open at desktop width the sidebar narrows. Which of the two a returning brand
shows is known only after several reads (the saved conversation, the brand's progress, the step's own saved
results). `src/components/workspace/shell-signals.ts` holds the rules:

- The conversation layout reports its panel (`setJourneyPanelOpen`) only once it knows what it shows. That
  report is written to `embel.panels` and is the truth from then on.
- Until then (`pending` on `Workspace`, `layoutPending` in `account-guided-interview.tsx`), the conversation
  lays itself out as this browser last saw the brand: with the panel, holding "Loading your brand", or
  without. The sidebar follows the same memory (`useJourneyPanelExpected`).
- The memory is of the panel beside the conversation, so it applies at 1024 px and up only. Below that there
  is one column and nothing to hold in place; a loading mark there only added something that moved.
- Nothing waits on a timer. An earlier version gave up on a remembered panel after three seconds; on a slow
  connection every read takes longer than that, and the sidebar widened and narrowed again.
- A step says whether it has results with `useWorkspaceResults` or `<WorkspaceResults>`
  (`workspace-slots.tsx`). A step that has not said either way is still loading.
- Addresses: a brand's conversation is at `?view=strategy`, and step addresses forward there. The brand's
  own address forwards to its next step: the conversation, or the brand kit once the brand is finished. The
  entry for `kit:<id>` records the second case, so a finished brand's own address keeps the wide sidebar.
- While the app moves between two addresses, the router's pathname is already the new one and the browser's
  `?view=` still the old one. `expectedPanelPage` covers that moment.

The work area has a `loading` view (`guided-work-view.ts`) for a returning brand whose Identity step is not
known yet. It used to show Inspiration, the earliest step, and then jump to the real one. Folded answers show
a grey placeholder instead of "Skipped" while the saved answers are read. The Logo step asks "Which logo
types should I explore?" only after its saved concepts and logo types have been read. Creative direction does
not say "Wait for your logo changes to save" while the logo is only still loading (`generation.loading`).

### Smaller rules

- Reading widths are in `em`, not `ch` (`--measure` in `tokens.css`). `ch` is the width of "0" in the font
  on screen, so a column sized in `ch` changes width when the web font replaces the fallback.
- A status that comes and goes must not take part in the flow. The brand kit's "preparing" bar sits on the
  lower edge of the tab bar instead of in a card above the content.
- A skeleton has the size of what replaces it (Plans: three stats and the detail line).
- Rows that wrap differently in the fallback font get a layout that does not depend on text width (Home's
  example prompts are stacked on phones).
- A panel whose content arrives later has a height before it arrives (the style studio's sources on phones).
- A control that is only switched off for a moment stays where it is. The reply box's chips kept losing and
  regaining their remove button during background reads, which resized the whole reply box each time; the
  button now stays, disabled (`removeHeld`), and a chip is one height with or without it.
- A button whose name is not known yet holds its place unseen with the shorter name. Creative direction's
  header button is "Create three directions" or "More directions"; on a phone the longer one takes its own
  row, and showing it first moved the button and the results when the answer arrived.

## Still open

- A first visit in a new browser, or after signing out, moves once: the sidebar's account rows arrive, and a
  brand's panel opens when its step is known.
- A link to one part of the chat (`#journey-voice` from an old `/naming` link) opens that part once the saved
  conversation has loaded, which pushes the parts below it down.
- An old step link opened directly (`/inspiration`, `/logo/directions`) shows the old standalone step for a moment
  before it forwards to the conversation. Opened from the brand's own address it forwards at once.
- On a phone the chat follows its newest message while the saved conversation arrives, so what was on screen
  moves up as it fills.
- A question's options open on the reply box when they are ready (the agreed behaviour), which pushes the
  conversation up once: a returning brand waiting at the Logo question still scores 0.12 at desktop width and
  0.35 on a phone for that one movement.
- The reply box grows by one row when a step adds its chip ("Logo: Concept 1") after loading.
- Folded answers in the chat re-wrap when the saved answers replace their placeholder.
- Projects on a phone: one card moved 12 px once in the last recording (score 0.005); not traced.
- Signed-out pages (sign in, sign up, the public Home) have not been recorded.
- Fonts: `next/font` already matches the fallback's metrics, so what remains is a fraction of a pixel per
  line.
- Pictures inside the conversation and the Library mostly have no `width` and `height`; their tiles have a
  fixed aspect ratio in CSS, which is why they do not show up in the measurements.

## Measuring

The measurements were taken with the `fix-layout-shift` skill's script (github.com/emilkowalski/skills):
every page loaded on DevTools' "Slow 4G" with the cache off, at 390 and 1440 px wide, recording each layout
shift and a video with the moving elements outlined. Use a signed-in session of a local test account
(`npm run dev:up`, then the journey test's account) and visit each brand once first, so the browser has its
memories. Half-finished brands matter: stop the journey test after Names, Inspiration, the Logo question,
Logo concepts and Creative direction to get one brand per step.

A page that only holds still on a fast connection has not been fixed. The first-paint script in particular
ran too late on Slow 4G while it sat after the sidebar, which no fast run showed.

`tests/client/shell-hints.test.ts` holds the first-paint script and the running page to the same address
rules. `tests/client/guided-work-view.test.ts` covers the `loading` view.
