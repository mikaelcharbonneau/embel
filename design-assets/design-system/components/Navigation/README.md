# Navigation: the sidebar

The app's one piece of navigation (December 1 design; the floating pill and the project bar are retired). It is a
full-height column on the left of every page, project pages included; there is no bar above the page. Implementation:
`src/components/journey/app-sidebar.tsx` and `app-sidebar.module.css`, mounted once by
`src/components/workspace/app-shell.tsx`.

- **Contents, top to bottom**: the Embel mark and wordmark (link "Embel home") with the collapse button; **New brand**,
  an outlined button to Home; the main pages Home, Projects and Library (`nav` "Main navigation"). Pinned to the
  bottom, after a hairline: Settings, the credits row ("112 credits left" and the plan, to Plans; credits only, never
  money; no number until the balance is known) and the Account row, which opens the account menu upward. Signed out,
  the bottom holds Sign in and Create account (filled) instead; on the sign-in and sign-up pages it holds nothing.
- **Reserved places**: a workspace switcher would be a row under the brand, and another page (such as Tools) would follow
  Library. Neither is shown until it exists.
- **Look**: 264 px (`sidebar-width`), white (`color-bg-paper`), a 1 px `color-border` hairline on the right, no
  shadow. Rows are 40 px tall with 6 px corners (`radius-small`); hover and the current page (`aria-current="page"`)
  use the light fill. Icons come from the Lucide set. The avatar is a 20 px circle (`radius-round`).
- **Collapsed**: a 64 px icon strip (`sidebar-width-collapsed`). Labels are hidden on screen but stay the accessible
  names, every control has a tooltip, and the credits row shows the number alone. The collapse button reads
  "Collapse the sidebar" / "Open the sidebar" (`aria-expanded`). The choice is kept in this browser (`embel.sidebar`);
  the server always renders the expanded sidebar.
- **Narrows by itself** while the brand conversation's side panel is open (`useJourneyPanelOpen`), unless the person
  widened it by hand; that choice lasts until the panel next opens or closes.
- **Below 1024 px**: the sidebar is hidden. A square outlined icon button at the top left of the page, "Open the
  menu", opens it as a drawer (304 px, at most 86% of the width) over a scrim, with `shadow-modal`. Focus moves to its
  "Close the menu" button; Escape, that button, the scrim and following a link close it, and focus returns to "Open
  the menu". The page behind is inert while it is open. Pages start below the button.
- **Stability**: the sidebar and the account button are the same elements on every page, so an open account menu or a
  dialog opened from it survives navigation. The Activity and sign-out dialogs render outside the sidebar so a closed
  drawer never hides them.
- Item states: default, hover, focus-visible (an inset ring), current. Motion: the drawer slides
  (`duration-slow`, `ease-drawer`) unless reduced motion is preferred; the width change has no animation.
