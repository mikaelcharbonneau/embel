import s from "./jobs.module.css";

/**
 * Tiny scenes: 240 by 96, one action each, at most five shapes, drawn with the page's four shapes only (circle,
 * square, quarter round, half round) in flat color. `data-moves` marks the shape that acts.
 */
const art = { viewBox: "0 0 240 96", className: s.scene, "aria-hidden": true } as const;

/** Everyone in a row looks the same; one place is free. */
export function RowScene({ a, b }: { a: string; b: string }) {
  return (
    <svg {...art}>
      <path d="M0 32h52v64H0zM62 32h52v64H62zM188 32h52v64h-52z" fill={a} />
      <circle data-moves cx="151" cy="66" r="30" fill={b} />
    </svg>
  );
}

/** Three names go in, one comes out on top. */
export function NamesScene({ a, b }: { a: string; b: string }) {
  return (
    <svg {...art}>
      <path d="M0 96a38 38 0 0 1 76 0zM82 96a38 38 0 0 1 76 0zM164 96a38 38 0 0 1 76 0z" fill={a} />
      <circle data-moves cx="120" cy="30" r="26" fill={b} />
    </svg>
  );
}

/** Three pictures, and a finger on one of them. */
export function PointScene({ a, b, c }: { a: string; b: string; c: string }) {
  return (
    <svg {...art}>
      <path d="M0 16h74v80H0zM166 16h74v80h-74z" fill={a} />
      <path d="M83 0h74v96H83z" fill={b} />
      <path d="M83 96a74 74 0 0 1 74-74v74z" fill={a} />
      <circle data-moves cx="106" cy="26" r="13" fill={c} />
    </svg>
  );
}

/** A folded pile: everything put away in one place. */
export function PileScene({ a, b, c }: { a: string; b: string; c: string }) {
  return (
    <svg {...art}>
      <path d="M20 72h200v24H20z" fill={a} />
      <path d="M36 46h168v24H36z" fill={b} />
      <path data-moves d="M88 44a32 32 0 0 1 64 0z" fill={c} />
    </svg>
  );
}
