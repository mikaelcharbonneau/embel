# Workspace (the brand conversation)

The layout of the brand conversation (December 1 design; record: `docs/app-shell-and-conversation-20261201.md`).
One conversation at every width. You provide the messages, the reply box, the current question and the step's
results. In the app it is `Workspace` in `src/components/workspace/workspace-layout.tsx`, styled by the
`conversation-layout`, `conversation-panel`, `conversation-dock`, `reply-dock` and `reply-question` classes in
`src/styles/conversation.css`. The design system's older `e-workspace*` classes are no longer used by the app.

- **It fills its container.** The conversation fills the content column beside the sidebar, from its top edge, and
  scrolls inside itself. Nothing in it is fixed to the window and it sets nothing on the document; the floating reply
  box is kept inside the conversation, never over the sidebar.
- **Questions: one centred column.** Steps that ask a question (Competitors, Audience, Positioning, Personality,
  Slogan, the naming questions, the logo types) show the messages in one column `container-reading` wide, scrolling
  above a reply dock pinned to the bottom. At 1024 px and up the messages keep to their newest end as replies arrive;
  a short conversation still starts at the top.
- **The question is attached to the reply box.** The current question's options are not in the conversation: the
  dock is one surface with a 1 px `color-border-control` border and the control radius, holding the question
  (`reply-question`), a hairline, then the reply box. The question has a head (`reply-question__head`: the question
  as `reply-question__title`, a `reply-question__hint`, and for several choices a `reply-question__meta` count such
  as "1 of 20 selected"), the options (`reply-question__body`, scrolling inside, capped near 44% of the
  conversation's height and about a third on short or narrow screens) and secondary actions (`reply-question__foot`:
  Add a competitor, Suggest more, More slogans). The dock sits outside the `log "Conversation"` live region, so
  options are never announced as messages. A step that renders its question with a portal (names, logo types)
  receives an element in the dock that stays out of sight while empty.
- **Options appear only when they are ready.** While Embel researches or writes, the conversation shows its
  thinking or progress line and Stop takes Send's place; the dock holds the reply box alone. There are no loading
  skeletons in the dock.
- **One click for one choice.** A single-choice question (Positioning, Personality, a slogan, name directness)
  answers with its click, exactly as Send would confirm it, once. Questions with several choices keep Send, whose
  label names the next step ("Continue to Audience").
- **The slogan is typed in the reply box.** Choosing a suggested line saves it. Typed text is the person's own
  slogan (Send reads "Use this slogan"; up to 120 characters) unless it ends with a question mark, which sends it to
  Embel. With nothing typed or chosen, Send reads "Skip the slogan". A preview of the brand with the typed line sits
  under Embel's message.
- **Results: a panel beside the conversation.** Steps with results (names, Inspiration, logo concepts, creative
  directions) turn the conversation into a side chat on the left (340 to 440 px) and open the results in a white
  panel on the right with a 1 px border and the panel radius, 16 px from the content edges. Its header holds the
  button that hides the conversation, the step's title and Close the panel; the body scrolls (and is the `work`
  size container); a footer can hold actions. The names and the logo concepts ask their questions first and open the
  panel once their results are on screen.
- **Close and reopen.** Close the panel re-centres the conversation, and a small card at the end of the messages
  ("Names · Show the panel") reopens it. A closed panel stays closed for its step; the next step's results open it
  again. While the panel is open the sidebar narrows by itself (`setJourneyPanelOpen`).
- **Hide the conversation** (1024 px and up). "Hide the conversation" / "Show the conversation" (`aria-expanded`)
  in the panel header gives the panel the full width and floats the same reply box over it, with its text, chips and
  files kept. The floating box has a grip ("Move the reply box. Drag it, or use the arrow keys."), a corner handle
  ("Resize the reply box. Drag it, or use the arrow keys."), a status line naming what Embel is working on, and a
  button that brings the conversation back. Arrow keys move or resize by 16 px (64 with Shift); the box is 320 to
  760 px wide, its text area at least 24 to 280 px tall, and it never leaves the conversation. It starts at the
  bottom centre, above any panel footer. It is the one part of the conversation with a shadow
  (`shadow-overlay`). Hidden, position and size are remembered per browser (`embel.workspace.reply`).
- **Below 1024 px** there is one column: the messages, then the step's results, then the reply dock with the
  attached question. No side panel, no floating box, nothing to hide.
- **Dialogs cover the whole window.** Name details, an enlarged concept, a direction board and the chosen brand open
  as modal dialogs.
- **Finished steps stay in the chat** as one-line folded entries with their answer and a Change button inside. The
  person's messages are bubbles on the right with the control radius; Embel's are plain text.
- **Send moves to the next step.** There is no Continue button in a step: the chosen result sits in the reply box as
  a chip ("Logo: Concept 1 · Version 2") and Send continues; with text typed, the text is a change to the chosen
  result where the step takes one. While Embel works, Stop replaces Send in the same place.
- **Save status.** There is no Saved indicator. A save that is under way or did not go through ("Saving…",
  "Changes not saved") shows by the reply box; "Saved" is never said.
