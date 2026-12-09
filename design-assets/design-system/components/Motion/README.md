# Motion

Tokens: `duration-fast` 120 ms, `duration-press` 160 ms, `duration-base` 200 ms, `duration-slow` 300 ms; loops `duration-loop-pulse` 1.6 s, `duration-loop-spin` 0.8 s, `duration-loop-sweep` 2.4 s; `ease-out`, `ease-in-out`, `ease-drawer`; `press-scale` 1 (pressed controls do not shrink, December 1), `enter-scale` 0.97, `enter-shift` 4 px, `stagger` 40 ms.

- Frequency decides: route changes, tabs, typing and Escape do not animate.
- Only opacity and transform move. Colour, border and background may fade over `duration-fast` with the keyword `ease`.
- Entrances animate. What closes leaves a little quicker (`menu-duration`, 150 ms; menus 120 ms): dialogs shrink to `enter-scale`, sheets and toasts sink, dimmed layers fade. The state changes on the press and the motion only shows it: the page behind takes clicks at once. Nothing already on screen moves because something else loaded.
- Everything can be interrupted: closed while it is still opening, it turns around from where it is. Menus and popovers are transitions between two states (`@starting-style`), not keyframes, for that reason.
- Every action shows a change within 100 ms on the control that was pressed: the pressed colour arrives with no fade and leaves over `duration-fast`.
- A native dialog with its own layout takes `e-enter-dialog` for the dialog entrance; a plain layer or picture takes `e-enter-fade` (`e-enter-fade--slow` beside a drawer).
- Hover effects exist only where a pointer can hover (`hover: hover` and `pointer: fine`). Nothing is reachable by hover alone.
- Never `ease-in`. Nothing a person triggers takes longer than `duration-slow`.
- **Reduced motion** removes movement and keeps feedback: scales become 1, shifts and stagger 0, fades stay at 120 ms, the skeleton keeps its pulse, the spinner pulses, and the progress bar is a static filled track.
