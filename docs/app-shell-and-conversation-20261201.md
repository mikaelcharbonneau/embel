# App shell and brand conversation (December 1, 2026)

The owner approved this design on December 1, 2026, after shaping it in an interactive prototype: the
"Embel chat-only journey" design canvas, https://claude.ai/artifact/FmQUTuQfzt4sbf2EQJcZ89, page
"Prototype". It replaces the navigation, shape and layout parts of
[brand-journey-redesign-plan-20261106.md](brand-journey-redesign-plan-20261106.md) (the floating pill
navigation, the project bar, rounder corners and the dot-grid canvas). The four journey steps, the
neutral ink accent, credits-only wording and the one-click start are unchanged.

The prototype is a design reference with sample content. Where the app works differently, the app is
right and this page says why.

## App shell

- **A full-height sidebar on the left** replaces the floating navigation and the project bar. Top to
  bottom: the Embel mark and a collapse button; **New brand** (an outlined button, never black); Home,
  Projects and Library; then, at the bottom, Settings, the credits left with the plan name (linking to
  Plans), and the account menu, which opens upward. Signed out, the bottom offers Sign in and Create
  account.
- **No top bar.** Pages start at the top of the content area. There is no step indicator and no
  "Saved" indicator. A save in progress or a failed save shows by the reply box (see below).
- **Collapsing.** The sidebar collapses to a 64 px strip of icons (from 264 px); labels stay as the
  accessible names. The choice is remembered on the device. While the conversation's side panel is
  open, the sidebar narrows by itself, unless the person widened it by hand; that hand choice lasts
  until the panel next opens or closes. A brand whose panel was open last time starts with the narrow
  sidebar and its panel, before it has loaded ([layout-stability.md](layout-stability.md), December 9).
- **Small screens (below 1024 px).** The sidebar is hidden; an "Open the menu" button at the top left
  opens it as a drawer over the page. Escape, the close button, the scrim or following a link closes it.
- **Workspace switcher** (workspaces, part 3, December 2): a row under the brand with the workspace's
  initial in a small ink square, its name and a chevron; its menu lists the person's workspaces (the
  current one ticked), Create workspace and Workspace settings. In the icon strip only the initial
  shows (the name is its accessible name and tooltip); the phone drawer has the same row. Code:
  `src/components/workspaces/`, contract in [workspaces-part3-contract.md](workspaces-part3-contract.md).
- **Styles** (December 8): a fourth page after Library, at `/styles`: a gallery of style cards and a card to
  create a custom style. Interface only for now, with one placeholder style; nothing is read or saved. Code:
  `src/components/styles/`.
- **Page footer** (December 8): the legal links rest at the bottom of the window on a short page and
  follow the content on a long one. Home and a brand's conversation have none.
- **Brand cards** (December 8): until a brand has a name, its card on Home and Projects shows the
  opening of the idea the person typed (up to four lines) where the logo or name would be, so unnamed
  brands can be told apart; the title stays "Untitled brand". Buttons that start a brand say **New
  brand**, as the sidebar does.
- **Not built yet:** a Tools page (left out until there is something real behind it). The sidebar has
  a place reserved for it, and nothing is shown for it meanwhile.
- Code: `src/components/workspace/app-shell.tsx`, `src/components/journey/app-sidebar.tsx`,
  `src/styles/concept-shell.css`.

## Brand conversation

- **One conversation at every width.** Embel's messages are plain text; the person's answers are
  bubbles on the right; finished steps fold into summaries with a way to change each answer.
- **Questions attach to the reply box.** A question's options (competitors, audience, positioning,
  personality, the naming questions, slogan, logo types) sit on top of the reply box as one surface:
  the question's title and hint, the options (scrolling inside), any secondary actions such as
  "Suggest more", then the text field. The options appear only when they are ready; while Embel
  works, only its working line shows and Stop takes Send's place.
- **One click for single-choice questions.** Choosing a positioning, a personality, a slogan or a name
  directness answers and moves on. Multi-choice questions (competitors, audience, naming approaches)
  use Send.
- **Typed text.** On a question, typed text goes to Embel, who reads it as the person's own answer or
  as a question. On Slogan, typed text is the person's own slogan ("Use this slogan"), unless it ends
  with a question mark; Send with nothing typed or chosen skips the slogan. At Logo, once a logo is
  chosen, typed text is a change to it ("Describe a change"): it is sent as soon as the logo can be
  changed, and until then it waits in the reply box with the reason (for example "Saving your
  choice…"); it never goes to Embel as a message (December 8). Elsewhere in Identity typed text is a
  question to Embel. A message never makes the chosen logo outdated: only a change to what the logo
  brief is made from does (migration `20261208120000_logo_brief_ignores_conversation.sql`).
- **Results open in a side panel.** Names, inspiration, logo concepts and creative directions open in a
  panel beside the conversation, which becomes a side chat on the left. The panel can be closed (a
  card in the conversation reopens it); the next results reopen it.
- **Collapsing the conversation (desktop).** A button in the panel hides the conversation; the panel
  takes the full width and the reply box floats over it. It can be moved by its handle and resized
  from its corner (the arrow keys work on both), shows Embel's working line, and has a button to bring
  the conversation back. Its position and size are remembered.
- **Small screens** keep one column: the conversation, the results inline, then the reply box with the
  attached question. No side panel, collapse or floating reply box.
- **Dialogs cover the whole window** (name details, enlarged logo concepts and direction boards).
- **Names are tiles**, each in its own typeface and colour pair (type and colour only, never a symbol;
  the logo is drawn in the Logo step). The style comes from the name itself, so a name looks the same
  wherever it appears. The twelve typefaces are self-hosted and load only where names are shown.
- **Save status.** "Saving…" and "Changes not saved" show by the reply box; "Saved" is not shown.
- Code: `src/components/workspace/workspace-layout.tsx` (the layout), `account-guided-interview.tsx`
  (what each step shows), `workspace-reply.tsx` (the reply box), `src/components/naming/name-style.tsx`
  and `name-fonts.ts` (name tiles), `src/styles/conversation.css`.

## Look

- **Sharp corners:** 6 px on controls (buttons, chips, inputs, the reply box, icon buttons), 8 px on
  cards, tiles, panels, menus and dialogs, 3 px on small thumbnails. No pill-shaped controls; genuine
  circles (avatars, radio dots, switches, spinners) use `--radius-round`.
- **Flat depth:** surfaces rely on a 1 px border. Only what sits on top of other content (menus,
  dialogs, toasts, the floating reply box, the drawer) keeps a faint shadow.
- **Plain canvas:** no dot grid anywhere. No press "squish" on controls.
- Colours, typefaces (Geist, Instrument Sans) and copy are unchanged. No magenta.
- The tokens live in `src/styles/embel/tokens.css` and the components in
  `src/styles/embel/components.css`; both are mirrored in `design-assets/design-system/`, which now
  runs ahead of the published design system (see its `SNAPSHOT.md` and `changelog.md`).
