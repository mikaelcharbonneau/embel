"use client";

import { useId, useState } from "react";
import { nameStyle, nameStyleVars, useNameFontClasses } from "@/components/naming/name-style";
import { cx } from "./parts";
import { useReportWear } from "./wears";
import base from "./landing.module.css";
import s from "./names.module.css";

const tries = ["Odd Socks", "Good Fern", "Velvet Goose", "Lemon Post", "Salt Street", "Copper Hen"];
const title = (key: string) =>
  key.replace(/(^|-)([a-z])/gu, (_, gap, letter) => (gap ? " " : "") + letter.toUpperCase());

/** Type a name and the whole section wears the style Embel shows that name in (naming/name-style.tsx). */
export function Names() {
  const id = useId();
  const fonts = useNameFontClasses();
  const [typed, setTyped] = useState(tries[0]!);
  const name = typed.trim() || "Your name";
  const style = nameStyle(null, name);
  useReportWear("names", style.background, style.color);
  // The name is one line, as large as its letters allow: its width in ems decides the size.
  const wide = Math.max(4.2, [...name].length * (style.transform === "uppercase" ? style.upper : style.lower) * 1.04);
  const tracking = parseFloat(style.tracking) * [...name].length;

  return (
    <section
      id="names"
      data-section="names"
      className={cx(base.wall, s.names, fonts)}
      style={
        {
          ...nameStyleVars(style, name, "tile"),
          "--field": style.background,
          "--field-text": style.color,
          "--field-strong": style.color,
          "--ems": Math.max(4.2, wide + tracking).toFixed(2),
        } as React.CSSProperties
      }
      aria-labelledby="names-title"
    >
      <div className={s.head}>
        <h2 id="names-title">Type a name. Watch it get dressed.</h2>
        <p>
          While you choose, Embel shows every name in letters and colors of its own, so you can tell them apart before
          you fall for one.
        </p>
      </div>
      <div className={s.try}>
        <label className="sr-only" htmlFor={id}>
          A name to try on
        </label>
        <input
          id={id}
          className={s.name}
          value={typed}
          maxLength={28}
          spellCheck={false}
          autoComplete="off"
          enterKeyHint="done"
          placeholder="Your name"
          onChange={(event) => setTyped(event.target.value)}
          onFocus={(event) => event.target.select()}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        />
      </div>
      <div className={s.foot}>
        <ul className={s.tries} aria-label="Names to try">
          {tries.map((option) => (
            <li key={option}>
              <button type="button" aria-pressed={option === name} onClick={() => setTyped(option)}>
                {option}
              </button>
            </li>
          ))}
        </ul>
        <p className={base.label} translate="no">
          <strong>{name}</strong>
          <span>Just trying it on</span>
          <span className={base.labelRow}>
            <i style={{ background: style.background }} />
            <i style={{ background: style.color }} />
            <span>{title(style.key)}</span>
          </span>
        </p>
      </div>
    </section>
  );
}
