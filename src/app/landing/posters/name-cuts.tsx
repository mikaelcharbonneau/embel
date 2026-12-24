"use client";

import { useEffect, useRef, useState } from "react";
import { nameCuts } from "./content";
import { PosterLine } from "./poster-line";

const CUT = 360;

/** Cuts through names from the list and stops on the chosen one. Every name fills the same line at the same height,
 * because the letters change width. It runs once, when the line is on screen. The page is served with the chosen name,
 * which is also all that people who prefer reduced motion see. */
function useCuts(count: number) {
  const line = useRef<HTMLSpanElement>(null);
  const [step, setStep] = useState(count - 1);

  useEffect(() => {
    const element = line.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        let next = 0;
        const cut = () => {
          setStep(next);
          next += 1;
          if (next < count) timer = window.setTimeout(cut, CUT);
        };
        cut();
      },
      { threshold: 0.9 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [count]);

  return { line, step };
}

/** One size for all names: 6.41 em of letters fill the line. */
export function NameCutsWide() {
  const { line, step } = useCuts(nameCuts.wide.length);
  const name = nameCuts.wide[step]!;
  return (
    <span ref={line}>
      <PosterLine line={{ ...name, ink: 6.41, left: 0.03 }} />
    </span>
  );
}

/** On a narrow poster the name takes two lines, each with its own size. */
export function NameCutsNarrow() {
  const { line, step } = useCuts(nameCuts.narrow.length);
  const [first, second] = nameCuts.narrow[step]!;
  return (
    <span ref={line} style={{ display: "grid", rowGap: "inherit" }}>
      <PosterLine line={{ ...first!, ink: 3.75, left: 0.02 }} />
      <PosterLine line={{ ...second!, ink: 3.05, left: 0.02 }} />
    </span>
  );
}
