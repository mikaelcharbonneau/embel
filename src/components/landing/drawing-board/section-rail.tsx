"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import styles from "./section-rail.module.css";

export type PageSection = { id: string; name: string };

/** The sections of the page along a ruler, each at its true place in the page, with a mark that follows the scroll.
 * Only shown beside the page on a computer; smaller screens use SectionMenu. */
export function SectionRail({ sections }: { sections: PageSection[] }) {
  const rail = useRef<HTMLElement>(null);
  const [places, setPlaces] = useState<number[] | null>(null);
  const [current, setCurrent] = useState(0);

  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const targets = sections.map(({ id }) => document.getElementById(id));
    let tops: number[] = [];
    let frame = 0;
    const follow = () => {
      frame = 0;
      const page = document.documentElement;
      const height = Math.max(1, page.scrollHeight);
      element.style.setProperty("--at", String(window.scrollY / height));
      element.style.setProperty("--seen", String(window.innerHeight / height));
      const line = window.scrollY + window.innerHeight * 0.4;
      setCurrent(Math.max(0, tops.filter((top) => top <= line).length - 1));
    };
    const measure = () => {
      const height = Math.max(1, document.documentElement.scrollHeight);
      tops = targets.map((target) => (target ? target.getBoundingClientRect().top + window.scrollY : 0));
      setPlaces(tops.map((top) => top / height));
      follow();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(follow);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", measure);
      cancelAnimationFrame(frame);
    };
  }, [sections]);

  return (
    <nav ref={rail} className={styles.rail} aria-label="Sections">
      <span className={styles.window} aria-hidden="true" />
      <ol data-placed={places ? true : undefined}>
        {sections.map(({ id, name }, index) => (
          <li key={id} style={places ? ({ "--place": places[index] } as CSSProperties) : undefined}>
            <a href={`#${id}`} aria-current={index === current ? "true" : undefined}>
              {name}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The same list behind a button in the strip. */
export function SectionMenu({ sections }: { sections: PageSection[] }) {
  const menu = useRef<HTMLElement>(null);
  return (
    <>
      <button type="button" className={styles.menuButton} popoverTarget="landing-sections">
        Menu
      </button>
      <nav ref={menu} id="landing-sections" className={styles.menu} popover="auto" aria-label="Sections">
        <ol>
          {sections.map(({ id, name }) => (
            <li key={id}>
              <a href={`#${id}`} onClick={() => menu.current?.hidePopover()}>
                {name}
              </a>
            </li>
          ))}
          <li>
            <Link href="/sign-in">Sign in</Link>
          </li>
        </ol>
      </nav>
    </>
  );
}
