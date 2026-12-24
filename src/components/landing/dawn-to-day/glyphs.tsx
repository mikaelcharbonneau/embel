import styles from "./dawn-to-day.module.css";
import { MARK_SQUARE, MARK_SQUARES } from "./scene/mark";

/** The Embel mark. With `lit`, that many of its eight squares have their colour. */
export function Mark({ lit, className = "" }: { lit?: number; className?: string }) {
  return (
    <svg viewBox="-1 -1 2 2" className={`${styles.mark} ${className}`} aria-hidden="true" focusable="false">
      {MARK_SQUARES.map(([x, y], index) => (
        <rect
          key={index}
          x={x - MARK_SQUARE / 2}
          y={-y - MARK_SQUARE / 2}
          width={MARK_SQUARE}
          height={MARK_SQUARE}
          data-lit={lit !== undefined && index < lit ? "" : undefined}
        />
      ))}
    </svg>
  );
}

/** The square at the end of a button. */
export function ArrowTile() {
  return (
    <span className={styles.tile} aria-hidden="true">
      <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75">
        <path d="M3 10h13M11 4.5 16.5 10 11 15.5" />
      </svg>
    </span>
  );
}

export function Chevron() {
  return (
    <svg
      className={styles.chevron}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
    >
      <path d="m3 5.5 5 5 5-5" />
    </svg>
  );
}
