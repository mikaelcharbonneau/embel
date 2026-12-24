import Link from "next/link";
import { PLAN_CATALOG, PLAN_MAX_MEMBERS, type PlanId } from "@/domain/billing";
import { Closing, SiteEnd } from "./closing";
import { Examples } from "./examples";
import { HeroDrawing } from "./hero-drawing";
import { HowItWorks } from "./how-it-works";
import { Jobs } from "./jobs";
import styles from "./page.module.css";
import { Price } from "./price";
import { Questions } from "./questions";
import { SectionMenu, SectionRail, type PageSection } from "./section-rail";
import { StepIn } from "./step-in";

const sections: PageSection[] = [
  { id: "start", name: "Start" },
  { id: "jobs", name: "The jobs" },
  { id: "how-it-works", name: "How it works" },
  { id: "step-in", name: "Step in" },
  { id: "examples", name: "Examples" },
  { id: "price", name: "Price" },
  { id: "questions", name: "Questions" },
];

const plans: PlanId[] = ["free", "pro", "studio"];
const seats = plans.map((plan) => ({ plan: PLAN_CATALOG[plan].name, members: PLAN_MAX_MEMBERS[plan] }));

/** Landing page version "Drawing board": lines, measurements and a grid show how a brand is made. */
export function DrawingBoardPage({ fonts }: { fonts: string }) {
  return (
    <div className={`${styles.page} ${fonts}`}>
      <a className={styles.skip} href="#content">
        Skip to content
      </a>
      <header className={styles.strip}>
        <Link className={styles.brand} href="/">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/embel-mark.svg" width={22} height={22} alt="" />
          Embel
        </Link>
        <span className={styles.stripRuler} aria-hidden="true" />
        <SectionMenu sections={sections} />
        <Link className={`${styles.stripLink} ${styles.signIn}`} href="/sign-in">
          Sign in
        </Link>
        <Link className={styles.stripButton} href="/sign-up">
          Start free
        </Link>
      </header>
      <div className={styles.layout}>
        <SectionRail sections={sections} />
        <main id="content" className={styles.board}>
          <div className={styles.units}>
            <section id="start" className={styles.hero}>
              <div className={styles.heroText}>
                <h1 className={styles.title}>
                  <span>From one</span> <span>sentence</span> <span>to a</span> <span>finished</span> <span>brand</span>
                </h1>
                <p className={styles.lead}>
                  Describe your business. Embel studies the market, finds names, draws the logo and makes the files. You
                  decide at every step.
                </p>
                <div className={styles.actions}>
                  <Link className={`${styles.button} ${styles.main}`} href="/sign-up">
                    Start free
                  </Link>
                  <a className={styles.button} href="#how-it-works">
                    See how it works
                  </a>
                </div>
                <p className={styles.quiet}>
                  Your files stay private, Embel never trains AI on them, and the results are yours to use.
                </p>
                <p className={styles.key}>
                  <span className={styles.keyDecision}>Your decisions</span> <span>Embel’s work</span>
                </p>
              </div>
              <HeroDrawing />
            </section>
            <Jobs />
            <HowItWorks />
            <StepIn seats={seats} />
            <Examples />
            <Price />
            <Questions />
            <Closing />
            <SiteEnd />
          </div>
        </main>
      </div>
    </div>
  );
}
