"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import walk1 from "./_art/walk-1.webp";
import walk2 from "./_art/walk-2.webp";
import walk3 from "./_art/walk-3.webp";
import { lines, tabs } from "./content";
import { useIdea, useIdeaFit } from "./idea";
import { PosterLine } from "./poster-line";
import styles from "./posters.module.css";

const EXAMPLE = "Socks that come in threes";

/** The first poster. The field sits inside the headline: Bring an idea, [the idea], leave with a brand. */
export function IdeaPoster() {
  const { idea, setIdea, start } = useIdea();
  const startButton = useRef<HTMLButtonElement>(null);
  const [taken, setTaken] = useState<string[]>([]);
  const [asked, setAsked] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { field, fit, ruler } = useIdeaFit(idea);

  // Coming back with the browser's Back button shows this page as it was left, so the legs walk back in.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => event.persisted && setLeaving(false);
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  function submit() {
    if (!idea.trim()) {
      setAsked(true);
      field.current?.focus();
      return;
    }
    setLeaving(true);
    start();
  }

  function take(next: string) {
    setIdea(next);
    setAsked(false);
    setTaken((before) => [...before, next]);
    // With a mouse the idea is ready to edit. On a phone the keyboard would cover the poster, so Start gets the focus.
    const target = window.matchMedia("(pointer: fine)").matches ? field.current : startButton.current;
    target?.focus({ preventScroll: true });
    field.current?.parentElement?.scrollIntoView({ block: "nearest" });
  }

  const ideaStyle = fit
    ? ({ fontSize: `${fit.size}px`, fontStretch: `${fit.width}%` } satisfies CSSProperties)
    : undefined;

  return (
    <section id="idea" className={`${styles.poster} ${styles.yellow} ${styles.hero}`} aria-labelledby="idea-title">
      <div className={styles.in}>
        <h1 id="idea-title" className={styles.heroHeadline}>
          <span className="sr-only">Bring an idea. Leave with a brand.</span>
          <span aria-hidden="true" className={`${styles.wide} ${styles.heroTop}`}>
            <PosterLine line={lines.bring} />
          </span>
          <span aria-hidden="true" className={`${styles.narrow} ${styles.heroTop}`}>
            <PosterLine line={lines.bringNarrow} />
            <PosterLine line={lines.ideaNarrow} />
          </span>
          <span aria-hidden="true" className={`${styles.wide} ${styles.heroEnd}`}>
            <PosterLine line={lines.leave} />
            <PosterLine line={lines.brand} />
          </span>
          <span aria-hidden="true" className={`${styles.narrow} ${styles.heroEnd}`}>
            <PosterLine line={lines.leaveNarrow} />
            <PosterLine line={lines.brandNarrow} />
          </span>
        </h1>

        <form
          className={styles.slab}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label className="sr-only" htmlFor="landing-idea">
            What do you want to make?
          </label>
          <span className={styles.field} data-wrap={fit?.wrap || undefined}>
            <textarea
              ref={field}
              id="landing-idea"
              rows={1}
              maxLength={2000}
              enterKeyHint="go"
              autoComplete="off"
              placeholder={asked ? "Type an idea first" : EXAMPLE}
              aria-describedby="landing-idea-note"
              style={ideaStyle}
              value={idea}
              onChange={(event) => {
                setIdea(event.target.value.replace(/\n/g, " "));
                setAsked(false);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                submit();
              }}
            />
            {ruler}
          </span>
          <button ref={startButton} type="submit" className={styles.start}>
            Start
          </button>
          <span id="landing-idea-note" role="status" className="sr-only">
            {asked ? "Type an idea first, or tear one off below." : ""}
          </span>
        </form>

        <p className={`${styles.copy} ${styles.lede}`}>
          Embel is an AI brand studio you talk to. Say what you want to make, and it works out who it’s for, what to
          call it and how it should look. Then you download the lot.{" "}
          <strong>Free to start, and your idea stays private.</strong>
        </p>

        <div className={styles.legs} data-leaving={leaving || undefined}>
          <Image src={walk1} alt="Three legs in matching cream socks with blue stripes, walking away." preload />
          <Image src={walk2} alt="" preload />
          <Image src={walk3} alt="" preload />
        </div>

        <p id="tabs-title" className={styles.takeOne}>
          No idea yet? Take one.
        </p>
      </div>

      <ul className={styles.tabs} aria-labelledby="tabs-title">
        {tabs.map((tab, place) =>
          tab ? (
            <li key={tab.idea} data-phone={tab.phone} data-taken={taken.includes(tab.idea) || undefined}>
              <button type="button" disabled={taken.includes(tab.idea)} onClick={() => take(tab.idea)}>
                {tab.idea}
              </button>
            </li>
          ) : (
            <li key={`gone-${place}`} aria-hidden="true" data-phone={place === 4 || undefined} data-taken />
          ),
        )}
      </ul>
    </section>
  );
}
