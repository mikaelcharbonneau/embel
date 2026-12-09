# Phone browsers: the platform layer

_December 9, 2026._ What makes the web app feel installed, not embedded, in Safari and Chrome on a
phone. Each rule is one declaration with its reason beside it; none of it detects devices.

- **Viewport** (`viewport` in `src/app/layout.tsx`): `viewport-fit=cover` paints the page edge to
  edge (without it every `env(safe-area-inset-*)` is 0); `interactive-widget=resizes-content` makes
  the Android keyboard shrink the page, so the reply box and bottom sheets stay above it. Zoom is
  never disabled: text fields are 16 px, so iOS has no reason to zoom into them. Keep them at 16 px.
- **Height**: the shell is `100dvh` (`src/styles/concept-shell.css`); what is inside takes `100%`.
- **Safe areas**: the shell pads the top and the sides; the bottom belongs to each page (the reply
  box, the footer, Home's own bottom space). The sidebar drawer, dialogs and sheets, toasts, the
  credits prompt and the style studio pad themselves. Anything new that is `position: fixed`, or
  pinned to the bottom, needs the matching inset.
- **Touch** ("Phone browsers" in `src/styles/embel/app.css`): no tap flash, no double-tap delay, no
  pull-to-refresh or whole-window rubber band, no text selection or callout on controls (content
  stays selectable), and 44 px tap targets under `(pointer: coarse)`: rows get taller, small
  controls get an invisible margin.
- **Sheets**: below 640 px a dialog is a bottom sheet as tall as its content, up to 90dvh.
- **Keyboards**: `enterKeyHint="send"` where Enter sends; no autocorrect or capitals on invented
  names, handles and domains.
- **Hover**: a `:hover` rule belongs in `@media (hover: hover) and (pointer: fine)`, or it sticks
  after a tap.

Checked in a phone-sized Chromium with a simulated notch and home indicator, upright and rotated.
That cannot show sticky hover, the real keyboard, rubber-banding or the browser's own bars: confirm
those on a real iPhone and a real Android phone. On iOS the keyboard covers the page instead of
resizing it; Safari scrolls the focused field into view, which is left as it is.
