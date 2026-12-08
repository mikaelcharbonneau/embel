# Accessibility

_December 8, 2026._ What was checked before launch, what was fixed, and how to check again.

## Audit

- Every browser test in `tests/e2e` (desktop and mobile) was run with axe-core scanning the page at the end of each
  test, and the signed-out pages (Home, Styles, Help, Terms, Privacy, Plans, sign-in, sign-up, password pages,
  Projects, Library, Settings, invitation, not found) were scanned and tabbed through at desktop and phone widths.
- Every focused control on those pages showed a visible focus ring (see [focus-rings.md](focus-rings.md)). Menus,
  dialogs, tabs, the reply box's move and resize handles and the name length range all work from the keyboard.
- Colour tokens meet WCAG AA for text (muted text #696965 is about 5:1 on the sunken background) and 3:1 for control
  borders.

## Fixed

- **The open brand's like buttons** (Inspiration): "Whole brand" and "Like this logo" were announced as "Like the
  whole … brand" and "Like … logo", which speech control can't match to the words on screen. Their names now start
  from those words: "Like the whole brand of …", "Like this logo from …".
- **Question options that scroll without anything focusable** (for example every option disabled while a save is
  checked) could not be scrolled from the keyboard. Such a list becomes one tab stop named after its question while
  it overflows (`src/components/workspace/scroll-region-access.ts`).

## Accepted

- axe reports "label-content-name-mismatch" on the sidebar's workspace switcher, account row and credits row because
  the decorative initial, avatar and icon-strip number are visible text. Their names contain the visible words
  ("My workspace", "Account", "30 credits left"), which is what speech control needs.
