"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { clock, DAYLIGHT, HOURS, momentAt, sectionAt, stopsFor, type Measures, type SectionId } from "./day";
import styles from "./dawn-to-day.module.css";
import { Chevron, Mark } from "./glyphs";
import { hillsIn, startLandscape, type Landscape } from "./scene/landscape";
import { lightAt } from "./scene/light";
import { display } from "./scene/colour";
import { StartButton } from "./sentence";
import { StartProvider } from "./start";

const css = (colour: readonly [number, number, number]) =>
  `rgb(${display(colour)
    .map((value) => Math.round(value * 255))
    .join(" ")})`;

/** Everything on the page that follows the time: the sky, the farm, the colour of the words and the list of hours. */
export function Morning({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLCanvasElement>(null);
  const farm = useRef<HTMLCanvasElement>(null);
  /** The time on the page, in minutes, so that React only works when the clock ticks. */
  const [minutes, setMinutes] = useState(5 * 60);

  useEffect(() => {
    const page = root.current!;
    const behind = sky.current!;
    const inFront = farm.current!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const html = document.documentElement;
    const themeColour = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const themeBefore = themeColour?.content;
    let stops: ReturnType<typeof stopsFor> = [];
    let landscape: Landscape | null = null;
    let painted = "";

    const measure = () => {
      const offset = window.scrollY;
      const tall = behind.clientHeight || window.innerHeight;
      const sections = {} as Measures["sections"];
      const reach = { start: 0.6, begin: 0.6 };
      for (const element of page.querySelectorAll<HTMLElement>("[data-section]")) {
        const box = element.getBoundingClientRect();
        const id = element.dataset.section as SectionId;
        sections[id] = { top: box.top + offset, height: box.height };
        const words = element.querySelector<HTMLElement>("[data-words]");
        if (words && (id === "start" || id === "begin"))
          reach[id] = (words.getBoundingClientRect().bottom - box.top) / tall;
      }
      stops = stopsFor({
        window: tall,
        end: html.scrollHeight - window.innerHeight,
        sections,
        startReach: reach.start,
        beginReach: reach.begin,
        hills: hillsIn(behind.clientWidth, tall),
      });
    };

    const follow = (atOnce = false) => {
      const moment = momentAt(stops, window.scrollY, still);
      landscape?.goTo(moment, atOnce);
      setMinutes(Math.round(moment.hour * 60));
      page.dataset.light = moment.hour >= DAYLIGHT ? "day" : "night";
      page.toggleAttribute("data-risen", moment.hour >= 6.9);
      // The browser's own bar and the page behind the canvases take the colour of the sky.
      const light = lightAt(moment.hour);
      const top = css(light.top);
      if (top !== painted) {
        painted = top;
        html.style.setProperty("--dawn-top", top);
        html.style.setProperty("--dawn-middle", css(light.middle));
        html.style.setProperty("--dawn-low", css(light.low));
        html.style.setProperty("--dawn-night", light.night.toFixed(3));
        if (themeColour) themeColour.content = top;
      }
    };

    measure();
    landscape = startLandscape({
      sky: behind,
      farm: inFront,
      still,
      onReady: () => (page.dataset.land = "ready"),
      onFail: () => (page.dataset.land = "still"),
    });
    page.dataset.land = landscape ? "sky" : "still";
    follow(true);

    const scrolled = () => {
      follow();
      landscape?.stir();
    };
    const resized = () => {
      landscape?.resize();
      measure();
      follow(true);
    };
    const stir = () => landscape?.stir();
    const sizes = new ResizeObserver(resized);
    sizes.observe(page);
    sizes.observe(behind);
    // A longer sentence pushes its button down, and the hills make room for it.
    const words = new ResizeObserver(() => {
      measure();
      follow();
    });
    for (const element of page.querySelectorAll("[data-words]")) words.observe(element);
    window.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("pointermove", stir, { passive: true });
    return () => {
      sizes.disconnect();
      words.disconnect();
      window.removeEventListener("scroll", scrolled);
      window.removeEventListener("pointermove", stir);
      landscape?.dispose();
      for (const name of ["--dawn-top", "--dawn-middle", "--dawn-low", "--dawn-night"]) html.style.removeProperty(name);
      if (themeColour && themeBefore) themeColour.content = themeBefore;
    };
  }, []);

  return (
    <StartProvider>
      <div ref={root} id="top" className={styles.page} data-light="night">
        <div className={styles.sky} aria-hidden="true">
          <canvas ref={sky} />
        </div>
        <a className={styles.skip} href="#main-content">
          Skip to content
        </a>
        <header className={styles.top}>
          <a className={styles.brand} href="#top" aria-label="Embel, back to the top">
            <Mark lit={sectionAt(minutes / 60) + 1} />
            <span>Embel</span>
          </a>
          <Link className={styles.signIn} href="/sign-in">
            Sign in
          </Link>
        </header>
        <Hours minutes={minutes} />
        <div className={styles.content}>{children}</div>
        <canvas ref={farm} className={styles.farm} aria-hidden="true" />
        <div className={styles.fallbackFarm} aria-hidden="true" />
      </div>
    </StartProvider>
  );
}

/** The menu of the page: what comes when. The current line carries the time as it passes. */
function Hours({ minutes }: { minutes: number }) {
  const [open, setOpen] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const now = sectionAt(minutes / 60);
  // The first and the last screen have a large button of their own.
  const offered = now > 0 && now < HOURS.length - 1;

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!nav.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <nav
      ref={nav}
      className={styles.hours}
      aria-label="On this page"
      data-open={open || undefined}
      data-shown={now > 0 || undefined}
    >
      <button
        type="button"
        className={styles.now}
        aria-expanded={open}
        aria-controls="hours"
        onClick={() => setOpen(!open)}
      >
        <span className={styles.time} aria-hidden="true">
          {clock(minutes / 60)}
        </span>
        <span>{HOURS[now]!.name}</span>
        <Chevron />
      </button>
      <ol id="hours">
        {HOURS.map(({ id, hour, name }, index) => (
          <li key={id}>
            <a href={`#${id}`} aria-current={index === now ? "location" : undefined} onClick={() => setOpen(false)}>
              <span className={styles.time} aria-hidden="true">
                {clock(index === now ? minutes / 60 : hour)}
              </span>
              {name}
            </a>
          </li>
        ))}
      </ol>
      <div className={styles.hoursStart} data-shown={offered || undefined} inert={!offered}>
        <StartButton className={styles.small} />
      </div>
    </nav>
  );
}
