import type { CSSProperties } from "react";
import Link from "next/link";
import { formatMonthlyPrice, PLAN_CATALOG, PLAN_MONTHLY_CREDITS } from "@/domain/billing";
import { COMPLETE_BRAND_CREDITS, STEP_CREDITS } from "@/domain/step-credits";
import page from "./page.module.css";
import styles from "./price.module.css";

const free = PLAN_MONTHLY_CREDITS.free;

const spent = (step: string) =>
  STEP_CREDITS.filter((row) => row.inCompleteBrand && row.step.startsWith(step)).reduce(
    (total, row) => total + row.credits,
    0,
  );

/** What one complete brand takes, from the same table as the Plans page. */
const parts = [
  { name: "Strategy", credits: spent("Strategy ·") },
  { name: "Voice", credits: spent("Voice ·") },
  { name: "Six logos", credits: spent("Identity · Logo") },
  { name: "Three directions", credits: spent("Identity · Creative direction") },
];

const wide = (credits: number) => ({ "--credits": credits }) as CSSProperties;

/** The free plan drawn as a ruler: one mark per credit, and how far one brand reaches. */
export function Price() {
  return (
    <section id="price" className={page.section}>
      <div className={page.head}>
        <h2 className={page.heading}>
          <span>One brand takes {COMPLETE_BRAND_CREDITS} credits.</span> <span>Free gives you {free}.</span>
        </h2>
        <p className={page.lead}>
          Work that isn’t delivered costs nothing: the credits come back. New ones arrive every month.
        </p>
      </div>
      <figure className={styles.ruler} style={{ "--count": free } as CSSProperties}>
        <ol>
          {parts.map(({ name, credits }) => (
            <li key={name} style={wide(credits)}>
              <strong>{name}</strong> {credits}
            </li>
          ))}
          <li className={styles.left} style={wide(free - COMPLETE_BRAND_CREDITS)}>
            <strong>Left for changes</strong> {free - COMPLETE_BRAND_CREDITS}
          </li>
        </ol>
        <div className={styles.ticks} aria-hidden="true">
          {[0, 5, 10, 15, 20, 25, 30].map((mark) => (
            <span key={mark} style={{ "--mark": mark / free } as CSSProperties}>
              {mark}
            </span>
          ))}
        </div>
        <figcaption>The {free} credits you get each month on the Free plan</figcaption>
      </figure>
      <div className={styles.plans}>
        <p>
          <strong>Start at {formatMonthlyPrice(PLAN_CATALOG.free.monthlyPriceCents)}.</strong> {PLAN_CATALOG.pro.name}{" "}
          is {formatMonthlyPrice(PLAN_CATALOG.pro.monthlyPriceCents)} a month for {PLAN_MONTHLY_CREDITS.pro} credits,{" "}
          {PLAN_CATALOG.studio.name} is {formatMonthlyPrice(PLAN_CATALOG.studio.monthlyPriceCents)} for{" "}
          {PLAN_MONTHLY_CREDITS.studio}. Prices are in US dollars.
        </p>
        <Link className={page.button} href="/plans">
          Compare plans
        </Link>
      </div>
    </section>
  );
}
