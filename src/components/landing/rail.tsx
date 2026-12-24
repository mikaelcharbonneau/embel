"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cx, StartFree } from "./parts";
import { sections, useWears, type SectionId, type Wear } from "./wears";
import s from "./landing.module.css";

/** The list of sections: at the side on wide screens, behind Menu on small ones. */
export function Rail() {
  const current = useCurrentSection();
  const wears = useWears();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const worn = (id: SectionId) => (current === id ? wearing(wears[id]) : undefined);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      menuButton.current?.focus();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  return (
    <header className={s.rail} data-open={open || undefined}>
      <div className={s.railTop}>
        <a className={cx(s.block, s.blockBrand)} href="#top" style={worn("top")} onClick={() => setOpen(false)}>
          <span className={s.mark} aria-hidden="true" />
          Embel
        </a>
        <button
          ref={menuButton}
          type="button"
          className={cx(s.block, s.blockMenu)}
          aria-expanded={open}
          aria-controls="landing-sections"
          onClick={() => setOpen((now) => !now)}
        >
          {open ? "Close" : "Menu"}
        </button>
        <StartFree small className={s.railStartTop} />
      </div>
      <div className={s.railList} id="landing-sections">
        <nav aria-label="On this page">
          <ul>
            {sections.map((section) => (
              <li key={section.id}>
                <a
                  className={s.block}
                  href={`#${section.id}`}
                  style={worn(section.id)}
                  aria-current={current === section.id ? "true" : undefined}
                  onClick={() => setOpen(false)}
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className={s.railEnd}>
          <SignIn />
          <StartFree small className={s.railStart} />
        </div>
      </div>
    </header>
  );
}

function SignIn() {
  const href = "/sign-in";
  return (
    <a className={s.block} href={href}>
      Sign in
    </a>
  );
}

const wearing = (wear: Wear) => ({ "--block": wear.bg, "--block-text": wear.text }) as CSSProperties;

/** The section that crosses the middle of the screen. */
function useCurrentSection(): SectionId {
  const [current, setCurrent] = useState<SectionId>("top");
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) setCurrent((entry.target as HTMLElement).dataset.section as SectionId);
      },
      { rootMargin: "-45% 0px -54% 0px" },
    );
    for (const section of document.querySelectorAll("[data-section]")) observer.observe(section);
    return () => observer.disconnect();
  }, []);
  return current;
}
