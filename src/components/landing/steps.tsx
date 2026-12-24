"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { nameStyle, nameStyleVars, useNameFontClasses } from "@/components/naming/name-style";
import { wear } from "./looks";
import { cx, Label, Logo, Picture, SectionHead, type LogoName } from "./parts";
import base from "./landing.module.css";
import s from "./steps.module.css";

/** The four steps, shown on one brand that gets a little more dressed in each. */
const steps: readonly { name: string; text: string; picture: () => ReactNode }[] = [
  {
    name: "Strategy",
    text: "Embel looks at your competitors, then asks who you’re for and why they should pick you.",
    picture: Question,
  },
  {
    name: "Voice",
    text: "You settle how the brand talks and what it’s called. Bring a name or find one here. A slogan is optional.",
    picture: Voice,
  },
  {
    name: "Identity",
    text: "Point at pictures you like. Embel draws six logos, then builds three complete looks around the one you pick.",
    picture: Logos,
  },
  {
    name: "Assets",
    text: "Brand images, guidelines and a design system come out ready to use, in the look you chose.",
    picture: Kit,
  },
];

/** Small screens show all four steps open, one under the other, so there is nothing to press there. */
const allOpen = "(max-width: 767px)";
const watchAllOpen = (changed: () => void) => {
  const query = window.matchMedia(allOpen);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

export function Steps() {
  const [active, setActive] = useState(0);
  const everyStep = useSyncExternalStore(
    watchAllOpen,
    () => window.matchMedia(allOpen).matches,
    () => false,
  );
  return (
    <section
      id="steps"
      data-section="steps"
      className={cx(base.wall, s.steps)}
      style={wear("o1")}
      aria-labelledby="steps-title"
    >
      <SectionHead
        id="steps-title"
        strong="Four steps, in the order"
        soft="you’d get dressed."
        label={<Label look="o1" />}
      >
        Strategy goes on first. Most people start with the hat.
      </SectionHead>
      <ol className={s.list}>
        {steps.map((step, index) => {
          const on = index === active;
          const Drawing = step.picture;
          const title = (
            <>
              <span className={s.number}>{index + 1}</span>
              {step.name}
            </>
          );
          return (
            <li key={step.name} className={s.step} data-active={on || undefined}>
              <h3>
                {everyStep ? (
                  <span className={s.title}>{title}</span>
                ) : (
                  <button
                    type="button"
                    className={s.title}
                    aria-expanded={on}
                    aria-controls={`step-${index + 1}`}
                    onClick={() => setActive(index)}
                  >
                    {title}
                  </button>
                )}
              </h3>
              <div id={`step-${index + 1}`} className={s.body}>
                <p>{step.text}</p>
                <div className={s.picture}>
                  <Drawing />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** One question of the conversation, three times its size and cut by the edge. */
function Question() {
  const answers = [
    ["Food lovers on weekend trips", "Visitors touring the Eastern Townships."],
    ["Restaurant buyers", "Sommeliers looking for local dry ciders."],
    ["Craft drink enthusiasts", "People who enjoy natural wine and craft beer."],
  ];
  return (
    <div
      className={s.question}
      role="img"
      aria-label="A question in Embel: Who should the brand speak to first? The first of three answers is chosen: Food lovers on weekend trips."
    >
      <p>Who should the brand speak to first?</p>
      {answers.map(([title, detail], index) => (
        <div key={title} className={s.answer} data-on={index === 0 || undefined}>
          <i />
          <span>
            <b>{title}</b>
            {detail}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The name in the style Embel gives it while you choose, with the voice that was settled beside it. */
function Voice() {
  const fonts = useNameFontClasses();
  const name = "Orchard Lane Cider";
  const style = nameStyle(null, name);
  return (
    <div className={cx(s.voice, fonts)}>
      <div className={s.nameTile} style={nameStyleVars(style, name, "tile")} translate="no">
        {name}
      </div>
      <p className={s.voiceTile}>
        <span>Personality</span>Crafted and rustic
      </p>
      <p className={cx(s.voiceTile, s.voiceSlogan)}>
        <span>Slogan</span>Grown here, pressed here
      </p>
    </div>
  );
}

/** The six logo concepts Embel drew for this brand. The fourth was chosen. */
const concepts: readonly [LogoName, string][] = [
  ["orchard-1", "letters with an apple inside"],
  ["orchard-apple", "an apple cut by orchard rows"],
  ["orchard-2", "three rising leaves"],
  ["orchard-chosen", "rising rows over the name, the chosen one"],
  ["orchard-3", "a badge with an orchard and a barn"],
  ["orchard-4", "an apple with a farmhouse over the name"],
];
function Logos() {
  return (
    <ul className={s.logos} aria-label="Six logo concepts for Orchard Lane Cider, made with Embel">
      {concepts.map(([name, alt]) => (
        <li key={name} data-chosen={name === "orchard-chosen" || undefined}>
          <Logo name={name} alt={alt} />
        </li>
      ))}
    </ul>
  );
}

function Kit() {
  const at = "(min-width: 1120px) 340px, 50vw";
  return (
    <div className={s.kit}>
      <Picture
        name="kit-orchard-board"
        widths={[560, 1120]}
        width={1600}
        height={2200}
        sizes={at}
        alt="Orchard Lane Cider’s brand board: logo, colors, typefaces and pictures on one page."
        className={s.kitBoard}
      />
      <Picture
        name="kit-orchard-square"
        widths={[480, 960]}
        width={1080}
        height={1080}
        sizes={at}
        alt="A square post with the slogan Grown here, pressed here."
      />
      <Picture
        name="kit-orchard-profile"
        widths={[480, 960]}
        width={1024}
        height={1024}
        sizes={at}
        alt="A profile picture with the logo."
      />
    </div>
  );
}
