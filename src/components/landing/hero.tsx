"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { carryIdea } from "./carry-idea";
import { changeIdea, firstIdea, ideaFor, ideaText, lookFor, optionsFor, type Idea, type IdeaPart } from "./idea";
import { ARIAL, face, INK, looks, PAPER, undressed, wear } from "./looks";
import { Board, cx, Headline, StartFree } from "./parts";
import { SentenceMenu } from "./sentence-menu";
import { useReportWear } from "./wears";
import base from "./landing.module.css";
import s from "./hero.module.css";

const parts: Record<IdeaPart, string> = {
  business: "What are you starting?",
  audience: "Who is it for?",
  feel: "How should it feel?",
};
/** The page's one entrance: after it loads, the outfit changes three times, once every 1.2 seconds, and rests. */
const entrance: readonly Idea[] = [ideaFor("an analytics company"), ideaFor("a cider house"), firstIdea];
const CUT = 1200;

export function Hero() {
  const [idea, setIdea] = useState(firstIdea);
  const [open, setOpen] = useState<IdeaPart | null>(null);
  const [touched, setTouched] = useState(false);
  const section = useRef<HTMLElement>(null);
  const look = lookFor(idea);
  const field = look ? looks[look].field : undressed.field;
  useReportWear("top", look ? field.bg : "#1A1A1A", look ? field.text : "#FFFFFF");
  useEntrance(section, touched, setIdea);

  const change = (part: IdeaPart, value: string) => {
    setTouched(true);
    setIdea((now) => changeIdea(now, part, value));
    setOpen(null);
  };
  const menu = (part: IdeaPart) => (
    <SentenceMenu
      label={parts[part]}
      value={idea[part]}
      options={optionsFor(idea, part)}
      open={open === part}
      onOpen={() => {
        setTouched(true);
        setOpen(part);
      }}
      onClose={() => setOpen((now) => (now === part ? null : now))}
      onChange={(value) => change(part, value)}
    />
  );
  const custom = touched && ideaText(idea) !== ideaText(firstIdea);

  return (
    <section
      ref={section}
      id="top"
      data-section="top"
      className={s.hero}
      style={wear(look)}
      aria-labelledby="landing-title"
      onPointerEnter={() => setTouched(true)}
      onFocus={() => setTouched(true)}
    >
      <div className={cx(base.wall, s.title)}>
        <Headline
          level={1}
          id="landing-title"
          className={s.headline}
          strong="Dress for the business you want."
          soft="Embel makes the outfit."
        />
        <p className={s.lead}>
          Describe your idea in a sentence. Embel works out the strategy, the words, the logo and the look with you,
          then hands you the files.
        </p>
      </div>

      <div className={s.request}>
        <div className={s.sentence} role="group" aria-label="Your idea in a sentence">
          <div>{sentence(menu)}</div>
          {/* The entrance's three sentences lie invisibly under the real one, so that the block is as tall as the longest
              from the start and the button below never moves while the outfits change. */}
          {entrance.map((each) => (
            <div key={each.business} className={s.room} aria-hidden="true">
              {sentence((part) => (
                <span className={s.word}>{each[part]}</span>
              ))}
            </div>
          ))}
        </div>
        <div className={s.go}>
          <StartFree
            className={s.start}
            onClick={(event) => {
              // A sentence the visitor made their own is waiting for them after they sign up.
              if (!custom || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              const { href } = event.currentTarget;
              void carryIdea(ideaText(idea)).then(() => window.location.assign(href));
            }}
          />
          <p className={s.safe}>No card needed. Your idea stays private and never trains an AI model.</p>
        </div>
      </div>

      <div className={s.result}>
        {look ? (
          <Board
            key={look}
            look={look}
            eager
            className={s.board}
            sizes="(min-width: 1120px) min(calc(50vw - 100px), max(calc(100svh - 276px), 360px)), (min-width: 900px) calc(50vw - 12px), 100vw"
          />
        ) : (
          <div className={s.nothing}>
            <p>Nobody has dressed this one yet.</p>
            <p>Start free, and Embel begins with your sentence.</p>
          </div>
        )}
      </div>

      <BigLabel idea={idea} />
      <p className="sr-only" role="status">
        {touched
          ? look
            ? `Now wearing ${looks[look].name}, made for ${looks[look].brandName}.`
            : "Not dressed yet."
          : ""}
      </p>
    </section>
  );
}

/** Always the same four lines, so that only the words change when the sentence does. */
const sentence = (word: (part: IdeaPart) => ReactNode) => (
  <>
    I’m starting
    <br />
    {word("business")} for
    <br />
    {word("audience")}
    <br />
    and it should feel {word("feel")}.
  </>
);

/** The label, large: the one place that says how to read the small ones further down. */
function BigLabel({ idea }: { idea: Idea }) {
  const id = lookFor(idea);
  const look = id ? looks[id] : null;
  const colors = look
    ? [
        [look.primary, "Main"],
        [look.accent, "Accent"],
        [PAPER, "Paper"],
        [INK, "Ink"],
      ]
    : [];
  return (
    <div className={s.label}>
      <div className={s.labelName} translate="no">
        <strong style={{ fontFamily: look ? face(look.heading) : ARIAL }}>
          {look ? look.brandName : "Your brand"}
        </strong>
        <span>{look ? look.name : "Colors to come, letters to come"}</span>
      </div>
      {look && (
        <ul className={s.colors} aria-label="Colors">
          {colors.map(([color, role]) => (
            <li key={role}>
              <i style={{ background: color }} />
              <span className="sr-only">{role} </span>
              {color}
            </li>
          ))}
        </ul>
      )}
      {look && (
        <p className={s.letters} translate="no">
          <span style={{ fontFamily: face(look.heading), fontWeight: 600 }}>{look.heading}</span>
          <span style={{ fontFamily: face(look.body) }}>{look.body}</span>
        </p>
      )}
      <p className={s.how}>Each section wears a look made with Embel.</p>
    </div>
  );
}

/** Runs the entrance once its pictures and typefaces are ready, and never for people who asked for less motion, have
 * already started reading on, or are saving data. */
function useEntrance(section: React.RefObject<HTMLElement | null>, touched: boolean, show: (idea: Idea) => void) {
  const done = useRef(false);
  const stopped = useRef(false);
  useEffect(() => {
    if (touched) stopped.current = true;
  }, [touched]);
  useEffect(() => {
    if (done.current) return;
    const saving = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saving || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    let live = true;
    const loadedAt = performance.now();
    const visible = () => {
      const box = section.current?.getBoundingClientRect();
      return !document.hidden && Boolean(box) && box!.bottom > window.innerHeight * 0.6;
    };
    const step = (index: number) => {
      if (!live) return;
      // Whoever takes over keeps what they see; a visitor who scrolled on finds the first outfit on the way back.
      if (stopped.current) return;
      show(entrance[index]!);
      if (index + 1 < entrance.length)
        timer = window.setTimeout(() => step(visible() ? index + 1 : entrance.length - 1), CUT);
      else done.current = true;
    };
    void ready(section.current).then(() => {
      // Too late to be an entrance: the visitor is reading.
      if (!live || stopped.current || !visible() || performance.now() - loadedAt > 6000) return;
      timer = window.setTimeout(() => step(0), CUT);
    });
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [section, show]);
}

/** The other outfits of the entrance: their boards decoded, their typefaces loaded. */
async function ready(element: HTMLElement | null) {
  if (!element) return;
  const ids = entrance.map((idea) => lookFor(idea)!);
  const current = element.querySelector<HTMLImageElement>("picture img");
  const boards = ids.map((id) => {
    const image = new Image();
    // The size the browser chose for the board on screen is the size it will choose for the others.
    image.src = (current?.currentSrc || `/landing/board-t2-1024.webp`).replace(/board-\w\d-/u, `board-${id}-`);
    return image.decode();
  });
  const style = getComputedStyle(element);
  const letters = ids.flatMap((id) => [looks[id].heading, looks[id].body]);
  const fonts = letters.map((name) => {
    const variable = /var\((--[\w-]+)\)/u.exec(face(name))![1]!;
    // The typeface without its fallback: that one is a font of the visitor's own system, and not every system has it.
    const [family] = style.getPropertyValue(variable).split(",");
    return family?.trim() ? document.fonts.load(`600 48px ${family}`) : Promise.resolve([]);
  });
  await Promise.all([...boards, ...fonts]).catch(() => new Promise(() => {}));
}
