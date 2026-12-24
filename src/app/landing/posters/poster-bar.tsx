"use client";

import { useEffect, useRef, useState } from "react";
import { AppLink } from "./app-link";
import { index } from "./content";
import { StartLink } from "./idea";
import styles from "./posters.module.css";

/** The page's only navigation: a black strip along the bottom, like the printer's line under a poster. Each square is
 * a poster in its own colour. Start turns yellow once the field in the first poster has left the screen. */
export function PosterBar() {
  const menu = useRef<HTMLDivElement>(null);
  const [fieldInView, setFieldInView] = useState(true);
  const [current, setCurrent] = useState<string>(index[0].id);

  useEffect(() => {
    const field = document.getElementById("landing-idea");
    const sections = index.flatMap(({ id }) => document.getElementById(id) ?? []);
    const start = new IntersectionObserver(([entry]) => entry && setFieldInView(entry.isIntersecting));
    if (field) start.observe(field);
    // The poster that crosses the middle of the screen is the current one.
    const middle = new IntersectionObserver(
      (entries) => {
        const entry = entries.find((item) => item.isIntersecting);
        if (entry) setCurrent(entry.target.id);
      },
      { rootMargin: "-50% 0px -50% 0px" },
    );
    sections.forEach((section) => middle.observe(section));
    return () => {
      start.disconnect();
      middle.disconnect();
    };
  }, []);

  return (
    <header className={styles.bar}>
      <a href="#idea" className={styles.barMark} aria-label="Embel, back to the top">
        <EmbelMark />
        <span className={styles.barName}>Embel</span>
      </a>
      <nav className={styles.barPosters} aria-label="Posters">
        <ul>
          {index.map((poster) => (
            <li key={poster.id}>
              <a
                href={`#${poster.id}`}
                data-color={poster.color}
                aria-current={poster.id === current ? "true" : undefined}
              >
                <span>{poster.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <button type="button" className={styles.barMenu} popoverTarget="poster-menu">
        Menu
      </button>
      <AppLink className={styles.barLink} href="/plans">
        Plans
      </AppLink>
      <AppLink className={styles.barLink} href="/sign-in">
        Sign in
      </AppLink>
      <StartLink className={styles.barStart} data-quiet={fieldInView || undefined}>
        Start
      </StartLink>

      <div ref={menu} id="poster-menu" popover="auto" className={styles.menu}>
        <ul>
          {index.map((poster) => (
            <li key={poster.id}>
              <a href={`#${poster.id}`} data-color={poster.color} onClick={() => menu.current?.hidePopover()}>
                {poster.label}
              </a>
            </li>
          ))}
        </ul>
        <div className={styles.menuLinks}>
          <AppLink href="/plans">Plans</AppLink>
          <AppLink href="/sign-in">Sign in</AppLink>
        </div>
      </div>
    </header>
  );
}

function EmbelMark() {
  return (
    <svg viewBox="0 0 1276 1276" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M131 891h254v254H131zM892 891h254v254H892zM512 1018h254v254H512zM131 130h254v254H131zM512 3h254v254H512zM892 130h254v254H892zM4 511h254v253H4zM1019 511h254v253h-254z" />
    </svg>
  );
}
