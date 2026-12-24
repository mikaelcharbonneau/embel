"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { looks, PAPER, wear, type LookId } from "./looks";
import { cx, Headline, Logo, SectionHead } from "./parts";
import { NamesScene, PileScene, PointScene, RowScene } from "./scenes";
import base from "./landing.module.css";
import s from "./jobs.module.css";

type Job = { look: LookId; before: string; after: string; detail: string; scene: ReactNode };

const jobs: readonly Job[] = [
  {
    look: "k1",
    before: "Look into the competition",
    after: "It looks into the competition.",
    detail: "Embel finds who you’re up against and what they promise, with links so you can check.",
    scene: <RowScene a="#2B4A61" b={looks.k1.accent} />,
  },
  {
    look: "o2",
    before: "Think of a name",
    after: "It thinks of names.",
    detail: "And runs quick checks on web addresses, social handles and trademarks.",
    scene: <NamesScene a="#9B4B47" b={looks.o2.accent} />,
  },
  {
    look: "t1",
    before: "Explain what you like",
    after: "You point. It takes the hint.",
    detail: "Pick pictures you like. No need to say “modern but timeless” to anyone.",
    scene: <PointScene a="#A81930" b={looks.t1.accent} c={PAPER} />,
  },
  {
    look: "o3",
    before: "Draw a logo",
    after: "It draws six.",
    detail: "Keep one, or say what to change in plain words.",
    scene: (
      <div className={s.logos}>
        <Logo name="orchard-apple" alt="" className={s.cutApple} />
        <Logo name="tidewild-chili" alt="" className={s.cutChili} />
      </div>
    ),
  },
  {
    look: "k3",
    before: "Write the rules",
    after: "It writes the rules too.",
    detail: "Guidelines, colors, letters and templates arrive in one download.",
    scene: <PileScene a="#4A4C95" b={looks.k3.accent} c={PAPER} />,
  },
];

/** The problem, undressed: one quiet line in the typeface nobody chose. */
function Arial() {
  return (
    <div className={cx(base.quiet, s.arial)}>
      <Headline strong="Too many good ideas" soft="leave the house in Arial." />
    </div>
  );
}

/** The jobs Embel takes over. Each card arrives as a plain to-do and gets dressed when it comes into view. */
export function Jobs() {
  const wall = useRef<HTMLUListElement>(null);
  const dressed = useDressing(wall);
  return (
    <section id="jobs" data-section="jobs" className={s.jobs} aria-labelledby="jobs-title">
      <Arial />
      <div className={cx(base.wall, s.intro)} style={wear(null)}>
        <SectionHead id="jobs-title" strong="Five jobs you can hand over." soft="You keep the last word.">
          Between the big decisions, making a brand is mostly small jobs. Embel does those and brings you the next
          decision.
        </SectionHead>
      </div>
      <ul ref={wall} className={s.wall}>
        {jobs.map((job, index) => {
          const on = index < dressed;
          return (
            <li key={job.look} className={cx(base.wall, s.card)} style={wear(on ? job.look : null)} data-dressed={on}>
              <p className={s.before}>{job.before}</p>
              <div className={s.after}>
                <h3>{job.after}</h3>
                <p>{job.detail}</p>
              </div>
              <div className={s.stage}>{job.scene}</div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * How many cards are dressed. All of them on the server, without scripts and for people who asked for less motion;
 * otherwise none while the wall is still off screen, then one more every 0.6 seconds, each with a hard cut.
 */
function useDressing(wall: React.RefObject<HTMLElement | null>) {
  const [dressed, setDressed] = useState(jobs.length);
  useEffect(() => {
    const element = wall.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (element.getBoundingClientRect().top < window.innerHeight) return;
    // Off screen, so nobody sees the cards undress.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDressed(0);
    let timer = 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry!.isIntersecting) return;
        observer.disconnect();
        const next = (count: number) => {
          setDressed(count);
          if (count < jobs.length) timer = window.setTimeout(() => next(count + 1), 600);
        };
        timer = window.setTimeout(() => next(1), 600);
      },
      { rootMargin: "0px 0px -35% 0px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [wall]);
  return dressed;
}
