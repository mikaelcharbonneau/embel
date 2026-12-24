/** How an idea is set in the first poster's field. */
export type IdeaFit = { size: number; width: number; wrap: boolean };

const WRAPPED_WIDTH = 75;

/** Sets an idea like a poster line: short ones in the widest letters, then narrower letters as it grows, then smaller
 * ones, and only then on several lines.
 * `em` is how wide the idea is, in em, in the narrowest (62), normal (100) and widest (125) letters; in between the
 * width changes evenly. `room` is the length of the line and `full` the full text size. The first of `wrapped` is the
 * smallest a single line gets; a longer idea wraps at the first of these sizes that keeps it to three lines. */
export function fitIdea(
  em: { narrow: number; normal: number; wide: number },
  room: number,
  full: number,
  wrapped: [number, ...number[]],
): IdeaFit {
  const target = room / full;
  if (em.wide <= target) return { size: full, width: 125, wrap: false };
  if (em.normal <= target)
    return { size: full, width: 100 + (25 * (target - em.normal)) / (em.wide - em.normal), wrap: false };
  if (em.narrow <= target)
    return { size: full, width: 62 + (38 * (target - em.narrow)) / (em.normal - em.narrow), wrap: false };
  if (room / em.narrow >= wrapped[0]) return { size: room / em.narrow, width: 62, wrap: false };
  const each = em.narrow + ((em.normal - em.narrow) * (WRAPPED_WIDTH - 62)) / 38;
  // Words rarely fill a line to its end, so count about a tenth more.
  const size = wrapped.find((px) => (each * px * 1.1) / room <= 3) ?? wrapped.at(-1)!;
  return { size, width: WRAPPED_WIDTH, wrap: true };
}
