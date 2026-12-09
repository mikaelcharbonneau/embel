# Embel Design System: snapshot

A copy of the published Embel Design System
(https://claude.ai/artifact/NrcVPniQFUPdtrBBtY9V8J), taken on November 14, 2026 from version
1794614133-df61, so sessions that cannot open claude.ai can read it.

- `README.md`: the system's rules (voice, colour, type, space, layout, motion, states, icons).
- `components/<Name>/README.md`: one page per component and pattern.
- `components/bundle.css`: every component class (`e-…`) and the icon masks. The icon names it
  defines are the design system's Lucide set.
- `tokens.css`: the tokens as CSS variables. (The published `tokens.json` is not part of this copy.)
- `changelog.md` and `contrast.md`.

## This copy is ahead of the published system (since December 1, 2026)

On December 1, 2026 the owner approved a sharper, flatter look with a sidebar instead of the floating
navigation. It was applied here and in the app; the published system still shows the November look.
Until the published system is brought up to date, this copy and the app are the reference, and the
published version 1794614133-df61 differs from them in these ways:

- `tokens.css`. Radius: `radius-inset` 3 px (was 4), `radius-small` 6 (was 8), `radius-control` 6
  (was 12), `radius-card` 8 (was 16), `radius-panel` 8 (was 20); `radius-pill` is now 6 px, a
  deprecated alias of `radius-control` (was 999); new `radius-round` 999 px for genuine circles and
  tracks. Shadow: `shadow-raised` is `none`; `shadow-overlay` and `shadow-modal` are tighter and
  fainter. `press-scale` is 1 (was 0.97). `nav-height` and `nav-offset` are 0 (were 56 and 16 px).
  New layout tokens `sidebar-width` 264 px and `sidebar-width-collapsed` 64 px.
- `components/bundle.css`. No rule uses `radius-pill`: icon buttons, chips, badges, counters,
  segmented controls and the old navigation items take `radius-control`; avatars, the radio, the
  switch, slider thumbs and tracks, spinners, progress tracks and the empty-state circle take
  `radius-round`. The reply box and the person's message take `radius-control`. Dialogs gain a
  hairline; toasts and the floating reply box use `shadow-overlay`; the section bar has a hairline
  instead of a shadow and no longer depends on the navigation's height. The navigation
  (`e-nav…`, `e-step…`) and Workspace (`e-workspace…`) blocks are still in the file, unused by the
  new shell, until they are removed.
- `README.md`, `changelog.md` and the component pages describe the December 1 look. The Navigation
  and Workspace pages are the exception: they change with the sidebar and the conversation layout
  themselves.
- `contrast.md`: the dot grid row is marked as no longer used; four pressed pairs added (December 9).
- December 9 (`changelog.md`, "closing motion and pressed colours"): `tokens.css` gains the pressed
  colours (`color-bg-pressed`, `color-accent-pressed`, `color-bg-danger-soft-pressed`,
  `color-bg-danger-pressed`) and the primitives `neutral-700`, `red-100` and `red-900`; in
  `components/bundle.css` menus and popovers are transitions that also close, backdrops fade in, the
  classes `e-enter-dialog` and `e-enter-fade` exist, and a "Pressed" block gives controls their
  pressed colour. The measure and the empty-state text are in `em` (same day, "widths in em").
- December 9 (`changelog.md`, "long text"): in `components/bundle.css`, `body` breaks a word longer than
  its line, `e-stack` and `e-menu` are one column that may be narrower than its widest child, and menu
  rows end in an ellipsis (`e-menu__text`).
- The published live previews and validation screens still show the November look.

Do not refresh this copy from the published system until the published system carries these changes:
a refresh would undo them. `src/styles/embel/components.css` must stay identical to
`components/bundle.css`, and `src/styles/embel/tokens.css` to `tokens.css` apart from the font stacks
(`tests/client/design-system-copy.test.ts`).
