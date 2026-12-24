import Link from "next/link";
import page from "./page.module.css";
import styles from "./closing.module.css";

/** "EMBEL" in Archivo Expanded ExtraBold as outlines, 1000 units to the em, letters 46 units closer than usual. */
const letters = [
  "M85 686L85 -2L801 -2L801 149L289 149L289 265L737 265L737 411L289 411L289 535L809 535L809 686Z",
  "M902 686L902 -2L1220 -2L1338 297Q1346 315 1356 343Q1365 371 1375 401Q1384 430 1392 453L1399 453Q1405 432 1415 404Q1424 376 1435 348Q1445 319 1453 297L1571 -2L1880 -2L1880 686L1677 686L1677 331Q1677 310 1678 284Q1678 258 1679 233Q1680 208 1680 190L1672 190Q1666 209 1657 235Q1648 261 1640 287Q1631 312 1623 331L1479 686L1293 686L1148 331Q1138 305 1129 278Q1119 251 1112 228Q1104 204 1099 190L1091 190Q1092 204 1093 227Q1093 250 1094 277Q1094 304 1094 331L1094 686Z",
  "M2004 686L2004 -2L2569 -2Q2625 -2 2670 20Q2715 41 2742 79Q2768 117 2768 168Q2768 213 2752 245Q2736 277 2709 297Q2681 317 2648 327L2648 331Q2687 339 2718 360Q2749 380 2767 415Q2785 450 2785 500Q2785 559 2757 601Q2728 642 2680 664Q2632 686 2572 686ZM2207 541L2504 541Q2536 541 2556 524Q2576 506 2576 470Q2576 451 2568 436Q2559 421 2542 413Q2525 404 2501 404L2207 404ZM2207 270L2487 270Q2510 270 2526 262Q2542 253 2551 238Q2560 223 2560 202Q2560 173 2540 156Q2520 138 2490 138L2207 138Z",
  "M2872 686L2872 -2L3588 -2L3588 149L3076 149L3076 265L3524 265L3524 411L3076 411L3076 535L3596 535L3596 686Z",
  "M3689 686L3689 -2L3892 -2L3892 522L4334 522L4334 686Z",
];
const [left, right, capHeight] = [85, 4334, 688];
/** The left and right edge of every letter. */
const edges = [85, 809, 902, 1880, 2004, 2785, 2872, 3596, 3689, 4334];

/** The first box of the drawing again, empty: the visitor's own sentence goes there. */
export function Closing() {
  return (
    <section className={styles.closing}>
      <div className={styles.sentence}>
        <h2 className={page.heading}>
          Your sentence goes here
          <span className={styles.caret} aria-hidden="true" />
        </h2>
        <Link className={`${page.button} ${page.main}`} href="/sign-up">
          Start free
        </Link>
      </div>
    </section>
  );
}

export function SiteEnd() {
  return (
    <footer className={styles.footer}>
      <nav aria-label="Embel">
        <Link href="/help">Help</Link>
        <Link href="/plans">Plans</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/sign-in">Sign in</Link>
      </nav>
      <figure className={styles.name}>
        <svg viewBox={`${left} -2 ${right - left} ${capHeight}`} role="img" aria-label="Embel">
          <g className={styles.guides}>
            <path d={`M${left - 900} -2H${right + 900}M${left - 900} ${capHeight - 2}H${right + 900}`} />
            <path d={edges.map((x) => `M${x} -140V${capHeight + 140}`).join("")} />
          </g>
          {letters.map((letter) => (
            <path key={letter} d={letter} />
          ))}
        </svg>
        <figcaption className={styles.across} aria-hidden="true" />
      </figure>
    </footer>
  );
}
