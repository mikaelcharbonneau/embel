/**
 * Two Lucide icons the design system's icon set does not carry yet (grip-vertical and message-square), drawn
 * inline at the system's 24 px grid and 1.5 stroke so they match `Icon`. They take the text colour.
 */
const frame = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function GripGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg {...frame} width={size} height={size}>
      <circle cx="9" cy="6" r="1" />
      <circle cx="15" cy="6" r="1" />
      <circle cx="9" cy="12" r="1" />
      <circle cx="15" cy="12" r="1" />
      <circle cx="9" cy="18" r="1" />
      <circle cx="15" cy="18" r="1" />
    </svg>
  );
}

export function MessageGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg {...frame} width={size} height={size}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}
