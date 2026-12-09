# Motion

December 9, 2026. One motion spec for the web app, the iPhone and iPad app (`embel-ios`) and the Android app
(`embel-android`). The values live in the design system's tokens (`src/styles/embel/tokens.css`); this document
says what moves, how it closes, what a press looks like and how each platform writes it.

The rules, in the order they matter:

1. **The state changes on the press.** A dialog is closed the moment it is dismissed: focus is back, the page
   behind takes clicks. Motion only shows the change. Nothing waits for an animation and no control is disabled
   while one runs.
2. **Everything can be interrupted.** Close something while it is still opening and it turns around from where
   it is. It never jumps to fully open first, and it never restarts.
3. **Only opacity and transform move.** Size and position in the layout do not animate.
4. **Entrances ease out; exits are a little quicker.** The person has already moved on.
5. **A pressed control changes colour at once and does not shrink** (owner decision, December 1:
   `press-scale` is 1).
6. **Hover exists only where a pointer can hover.** On a phone a tap must not leave a control looking hovered.
7. **Reduced motion removes movement and keeps feedback.** Fades stay, at 120 ms; scales and shifts are off.
8. **Frequency decides.** Route changes, tabs, typing and keyboard shortcuts do not animate.

## Values

| Token             | Value                             | Used for                                              |
| ----------------- | --------------------------------- | ----------------------------------------------------- |
| `duration-fast`   | 120 ms                            | Colour changes; every fade under reduced motion       |
| `menu-duration`   | 150 ms                            | Menus and popovers opening; everything that closes    |
| `duration-base`   | 200 ms                            | Dialogs and content entering                          |
| `duration-slow`   | 300 ms                            | Sheets and drawers; finished results                  |
| `ease-out`        | `cubic-bezier(0.23, 1, 0.32, 1)`  | Entrances and exits                                   |
| `ease-drawer`     | `cubic-bezier(0.32, 0.72, 0, 1)`  | Sheets and drawers                                    |
| `enter-scale`     | 0.97                              | Dialogs, menus and popovers grow from and shrink to it |
| `enter-shift`     | 4 px                              | Toasts and turns rise by it; sheets move 12 times it  |
| `press-scale`     | 1                                 | Pressed controls keep their size                      |

The same curves on the other platforms:

| Token         | SwiftUI                                                 | Compose                                                         |
| ------------- | ------------------------------------------------------- | --------------------------------------------------------------- |
| `ease-out`    | `.timingCurve(0.23, 1, 0.32, 1, duration: 0.2)`          | `tween(200, easing = CubicBezierEasing(0.23f, 1f, 0.32f, 1f))`   |
| `ease-drawer` | `.timingCurve(0.32, 0.72, 0, 1, duration: 0.3)`          | `tween(300, easing = CubicBezierEasing(0.32f, 0.72f, 0f, 1f))`   |

Anything a finger drags (the iPad drawer, the iPhone menu sheet, Android's back swipe) follows the finger and
settles with the platform's own spring; those are described in the apps and are not timed by this table.

## What moves

| Element                               | Opens                                         | Closes                                          |
| ------------------------------------- | --------------------------------------------- | ----------------------------------------------- |
| Dialog                                | Fades in and grows from 0.97, 200 ms          | Fades out and shrinks to 0.97, 150 ms           |
| Dialog as a bottom sheet (under 640 px) | Slides up 48 px and fades in, 300 ms          | Sinks 48 px and fades out, 150 ms               |
| The dimmed layer behind a dialog      | Fades in with the dialog                      | Fades out with the dialog, from where it was    |
| Menu, popover                         | Fades in and grows from its corner, 150 ms    | Fades out and shrinks to its corner, 120 ms     |
| Toast                                 | Rises 4 px and fades in, 200 ms               | Sinks 4 px and fades out, 150 ms                |
| Sidebar drawer (under 1024 px)        | Slides in, 300 ms; its dimmed layer fades in  | Slides out, 300 ms; its dimmed layer fades out  |
| Chat turn, folded answer              | Rises 8 px and fades in, 300 ms               | Does not animate (it is replaced by new content) |
| A question's options                  | Rise 8 px and fade in, 300 ms, 80 ms behind Embel's reply | Do not animate                      |
| Names, creative directions            | Fade in over 300 ms, in a wave of at most 180 ms | Do not animate                               |
| The results panel's content           | Rises 8 px and fades in, 300 ms               | Does not animate                                |

Not animated on purpose: page changes, tabs, the width the conversation gives up to the side panel and the
collapsing sidebar on a desktop (both change the layout, rule 3), and the thinking panel.

## Results arriving

December 9. The moments the journey is for: Embel answers, names appear, directions are drawn. Every arrival
in a whole journey was recorded (which elements were added, and whether anything was animating them). Turns of
the conversation already rose in; the options, the answers, the panel and the results appeared with no motion.

**The rule: what arrives while the person waits animates. What was already saved when the brand was opened is
simply there, and so is anything a press asks for directly** (Show more names, the Saved filter, reopening a
panel). The test is whether a waiting state was on screen before the thing appeared: Embel thinking, placeholder
tiles, "Drawing". `src/components/ui/arrivals.ts` holds it: `useArrivals(keys, waiting)` for a list,
`useArrived(present, waiting)` for one thing, `playArrival(element)` for an element that stays while its
content changes.

When Embel's next question arrives:

| Element | Role | Starts | Duration | Motion | Relationship |
| --- | --- | --- | --- | --- | --- |
| Embel's reply | Lead | 0 ms | 300 ms | Fade and 8 px rise; its words then fade in one by one | |
| The question's options, on the reply box | Support | 80 ms | 300 ms | Fade and 8 px rise, as one block | Overlaps the reply |
| The option cards inside | Static | | | | The block carries them: one entrance per container |
| The reply box and its frame | Static | | | | It is where the person types; it never moves |

When the person answers: the options go at once (the state changes on the press), and the folded answer rises
into the conversation like any other turn.

When a step's results open beside the conversation, or the next step's replace them: the conversation takes
its narrower width at once, and the panel fades and rises 8 px over 300 ms. Its content is already in it
(the Inspiration gallery does not stagger: it is browsed, not awaited).

When results replace their placeholders:

| Element | Role | Starts | Duration | Motion | Relationship |
| --- | --- | --- | --- | --- | --- |
| Name tiles, first to eighth | Lead | 0, 42, 79, 110, 135, 155, 169, 177 ms | 300 ms | Fade | A wave: the gaps shrink |
| Every later name of the batch | Support | 180 ms | 300 ms | Fade | Together with the eighth |
| A direction's title, palette and type (three cards) | Support | 0, 42, 79 ms | 300 ms | Fade | A wave |
| A direction's board | Lead | When its picture has loaded | 600 ms | The blur reveal it already had | Its own moment |
| A logo concept | Lead | When it is drawn | | The drawing frame and reveal it already had | Unchanged |

`arrivalStep(order)` gives the delays, in steps of the `stagger` token (40 ms): eased, and capped at the eighth
result, so a batch of a hundred takes no longer than a batch of eight and the group never moves like a
metronome. A second after a batch has arrived it is ordinary content again, so Show more never replays it.

Nothing waits for any of this: options take clicks from their first frame, and a tile can be chosen while it
fades. Under reduced motion the delays and the rise are gone and everything fades in together over 120 ms.

Considered and left without motion:

- **The Inspiration gallery.** It is browsed and scrolled, and new rows load as the person scrolls: motion there
  would be in the way of reading.
- **Chips in the reply box** ("Competitors: Northloaf Bakery"). They answer a press, many times a minute.
- **The naming questions** (approaches, directness, length). Each follows a press at once; they are steps of one
  form, not arrivals.
- **The brand board on Assets.** The page is opened again and again to download files; its pictures keep their
  plain fade as they load.
- **Home turning into the conversation.** A page change (rule 8).
- **The thinking panel folding** to "Thought for 12 seconds", as before.

Reopening a brand at the competitors question shows Embel checking the research first, so the options follow
that in; at every other step a reopened brand shows its question and results with no entrance. Turns of the
conversation still rise in once when a brand is reopened, as they did before this change.

## Pressed

Every control shows that it took the press within 100 ms, on the control itself. The colour arrives with no
fade, so a quick tap shows it, and leaves with the control's usual 120 ms fade. On a phone there is no hover
and no tap highlight, so this is the only sign that a press landed.

| Control                                              | Pressed colour                                   |
| ---------------------------------------------------- | ------------------------------------------------ |
| Secondary and quiet buttons, icon buttons, chips, segmented items, avatar buttons, menu rows, sidebar rows | `color-bg-pressed` (`neutral-200`, one step past hover) |
| Primary buttons and filled icon buttons              | `color-accent-pressed` (`neutral-700`, one step past hover) |
| Danger button; danger menu row                       | `color-bg-danger-soft-pressed` (`red-100`)       |
| Filled danger button                                 | `color-bg-danger-pressed` (`red-900`)            |

Disabled and busy controls do not respond. On iPhone and iPad a button style changes the background while
`configuration.isPressed` and keeps the size. On Android the Material ripple is the pressed state; nothing
shrinks.

## How the web app does it

**Menus and popovers that stay in the page** (`Menu`, `.e-menu`, `.e-popover`) are CSS transitions between two
states, with `@starting-style` for the entrance and `transition-behavior: allow-discrete` so `display` waits
for the fade. A transition starts from the current value, which is what makes it interruptible; a keyframe
animation always starts from its first frame, which is why these are no longer keyframes. `menu.tsx` keeps
the rows rendered until the fade has ended and marks the closing menu `inert`.

**What React removes** (dialogs, toasts, the filter popover, the drawer's dimmed layer) has nothing left to
animate once it is gone. `src/components/ui/leave.ts` leaves a copy where the element was:

- `useLeave(ref, motion)` in the component; or `leave(element, motion, gone)` just before a dialog that stays
  in the page is closed with `close()` (the brief editor, `ContextDetails`).
- The copy starts from the element's opacity and transform at that moment, so a dialog closed at 30% of its
  entrance fades out from 30%.
- The copy is `inert`, hidden from assistive technology and takes no clicks. It removes itself when its fade
  ends. Ids and field names are stripped so nothing in the page is duplicated.
- It is placed at the end of the page, or inside the open dialog the element was opened from (nothing in the
  page can show above an open modal dialog), or beside the element when its look depends on where it sits
  (`inPlace`: a toast in its dark region, a form styled by its page).

**Entrances** are the design system's keyframes (`e-enter`, `e-rise`, `e-fade`, `e-slide-up`, `e-slide-in`).
A CSS module cannot name a keyframe defined elsewhere (the name is rewritten and the animation silently does
nothing), so a native dialog with its own layout takes the class `e-enter-dialog`, and a plain layer or picture
`e-enter-fade`.

**Hover** rules sit inside `@media (hover: hover) and (pointer: fine)`. Rules that reveal something on hover
or focus (a heart on an inspiration tile, the actions of a name tile) are left as they are: on a phone the tap
that would "stick" the hover is what reveals them.

## Checking a change

Interrupting is the test; a single click and a screenshot will not find these bugs.

- Close it at about 30% and 70% of its entrance, and open it again while it closes. Opacity must continue from
  where it was, in both directions.
- Toggle it five times within a second. It ends in the state of the last press and leaves nothing behind
  (`document.querySelectorAll("[data-leaving]")` is empty a moment later).
- Press Escape halfway. It closes and focus returns to what opened it.
- Click the page where it was while it fades. The click goes through.
- Repeat with reduced motion, and ten times slower (multiply the duration tokens) to see a jump that is too
  quick to see at full speed.

What was interrupted on December 9, in Chromium, at normal speed and with reduced motion (menus and the shared
dialog also ten times slower):

| Where | Interrupted by | What happened before | Fix |
| --- | --- | --- | --- |
| Menus (tried on a brand card's; the others share the component) | Closing at 30% and 70%; reopening while closing; five quick toggles | Vanished at once; reopening restarted from zero | Keyframes replaced by transitions (`components.css`, `.e-menu`); rows kept while fading (`menu.tsx`) |
| Shared dialog | Escape at 30%, 70% and when open | Vanished at once, backdrop too | Leaving copy with its backdrop (`dialog.tsx`, `leave.ts`) |
| Sign-in, brief editor (the context sheet shares its code), inspiration picture, style studio | Escape and a backdrop press at 30%, 70% and when open | Vanished at once; four of them also appeared with no entrance | Leaving copy; `e-enter-dialog` for the entrance |
| Filter popover in the style studio | Escape; five quick toggles | Vanished at once | Leaving copy beside it (`studio-sources.tsx`) |
| Toast | Dismissed, timed out or replaced while rising | Vanished at once | Leaving copy in the toast region (`toast.tsx`) |
| Sidebar drawer | Closed at 30% of sliding in | The drawer turned around correctly; its dimmed layer appeared and vanished at once | The layer fades in and a copy fades out (`app-sidebar.tsx`) |

Did not break: focus returned to the opener every time, a click on the page went through while a copy was
fading, no copy was left behind, and a menu ended in the state of the last press.

Needs a real phone: the pressed colours under a finger (Chromium's touch emulation was used), and that hover no
longer sticks after a tap on iOS Safari and Android Chrome.

## Still open

- Browsers without `@starting-style` or `transition-behavior: allow-discrete` (older Safari and Firefox) show
  menus without the fade; they open and close at once, as before. Not tried in Safari or Firefox.
- Older buttons that are not design-system components (`primaryButton` and `secondaryButton` in the logo
  screens, the download options) have a hover colour and no pressed colour yet.
- The reveal-on-hover rules in Inspiration and on name tiles are not gated (see "Hover").
- iPhone, iPad and Android: closing motion and pressed colours follow this document in their own pull requests.
- Results arriving: seen in Chromium at full speed and ten times slower, on a desktop width. Not seen on a phone
  width, in Safari or Firefox, or with real generation times (the stand-in provider answers in a few seconds).
