import type { CSSProperties, ReactNode } from "react";
import styles from "./posters.module.css";

/** One line of a headline, measured so its letters touch both edges of the poster.
 * `width` is the letter width (Archivo's width axis, 62 to 125). `ink` is how wide the printed letters are and `left`
 * the empty space before the first one, both in em at that letter width. docs/landing-posters.md says how to measure
 * a new line. `fill` is the share of the poster the line spans. */
export type Line = { text: string; width: number; ink: number; left: number; fill?: number };

type LineStyle = CSSProperties & Record<"--ink" | "--left" | "--fill", number>;

export function lineStyle({ width, ink, left, fill = 1 }: Omit<Line, "text">): LineStyle {
  return { fontStretch: `${width}%`, "--ink": ink, "--left": left, "--fill": fill };
}

/** `children` replaces the plain text when a letter is swapped for an object. */
export function PosterLine({ line, className, children }: { line: Line; className?: string; children?: ReactNode }) {
  return (
    <span className={className ? `${styles.line} ${className}` : styles.line} style={lineStyle(line)}>
      {children ?? line.text}
    </span>
  );
}

/** A headline is broken differently on wide and narrow posters, so both settings are in the page and one is shown.
 * Screen readers get the sentence once, in ordinary capitals. */
export function Headline({
  id,
  say,
  wide,
  narrow,
  className,
}: {
  id?: string;
  say: string;
  wide: ReactNode;
  narrow?: ReactNode;
  className?: string;
}) {
  return (
    <h2 id={id} className={className ? `${styles.headline} ${className}` : styles.headline}>
      <span className="sr-only">{say}</span>
      <span aria-hidden="true" className={narrow ? styles.wide : styles.lines}>
        {wide}
      </span>
      {narrow && (
        <span aria-hidden="true" className={styles.narrow}>
          {narrow}
        </span>
      )}
    </h2>
  );
}
