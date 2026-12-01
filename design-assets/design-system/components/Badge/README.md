# Badge and chip

Small labels. A badge states something; a chip does something. You provide the words and, for a badge, the tone.

- **Badge** (static, 24 px): status in neutral, positive, warning or danger; "Current plan", "No logo yet", "Complete". Tone badges always carry an icon or a clear word.
- **Chip** (interactive, 36 px in a 44 px target): a starter prompt, a filter, a removable item. Selected (`aria-pressed`) adds a tick and an ink edge on `color-bg-selected`.
- **Counter**: a small tabular number beside a label.
- Neither is a pill (December 1): both take `radius-control` (6 px), like buttons. Size tells them apart from buttons: a badge is 24 px, a chip 36 px, a button 44 px.
