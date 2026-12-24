"use client";

import { useState, type CSSProperties } from "react";
import {
  orchardLane,
  orchardLaneLogoPicture,
  orchardLaneLogos,
  type LogoGuide,
  type OrchardLaneLogo,
} from "./orchard-lane";
import { orchardLaneOutlines } from "./orchard-lane-outlines";
import styles from "./hero-drawing.module.css";

// Every position below is in grid squares, the unit the whole page is drawn on (--u in page.module.css).

/** From a tablet up: the six logos in a column, the picked one beside them. */
const WIDE = { width: 28, height: 21, tryTop: 0.8, tryStep: 3.36, trySize: 3, stage: { x: 16.2, y: 10.9 } };
/** On a phone: the six in a row, the picked one below. */
const NARROW = {
  width: 16,
  height: 19.2,
  bus: 2,
  tryTop: 2.9,
  tryLeft: 0.7,
  tryStep: 2.48,
  trySize: 2.2,
  stage: { x: 8, y: 12.9 },
};

/** The lines start inside the frame of the sentence above them, so no gap shows at any size. */
const START = -0.06;

/** The largest size that fits, keeping the logo's proportions. */
function fit([left, top, right, bottom]: OrchardLaneLogo["box"], maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / (right - left), maxHeight / (bottom - top));
  return { width: (right - left) * scale, height: (bottom - top) * scale };
}

/** One sentence, the six logos Embel drew from it and the one that was picked, measured. Picking another one redraws
 * the sheet. Black is Embel's work; orange is the person's decision. */
export function HeroDrawing() {
  const [picked, setPicked] = useState({ index: 2, again: false });
  const logo = orchardLaneLogos[picked.index]!;
  const [left, top, right, bottom] = logo.box;
  return (
    <figure className={styles.sheet} data-again={picked.again || undefined}>
      <div className={styles.request}>
        <span className={styles.requestNote}>You wrote</span>
        <p>{orchardLane.request}</p>
      </div>
      <div className={styles.tree}>
        <Lines picked={picked.index} logo={logo} />
        <fieldset className={styles.tries}>
          <legend>
            <span>Embel drew six logos.</span> <span>Pick another one.</span>
          </legend>
          {orchardLaneLogos.map(({ id, shows }, index) => (
            <label key={id} className={styles.try}>
              <input
                type="radio"
                name="orchard-lane-logo"
                checked={index === picked.index}
                onChange={() => setPicked({ index, again: true })}
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={orchardLaneLogoPicture(id, "small")} width={320} height={320} alt={shows} />
            </label>
          ))}
        </fieldset>
        <MeasuredLogo key={logo.id} logo={logo} />
      </div>
      <figcaption className={styles.titleBlock}>
        <span>{orchardLane.name}, an example brand</span>
        <span>
          Logo {picked.index + 1} of {orchardLaneLogos.length}
        </span>
        <span>
          {right - left} × {bottom - top} px
        </span>
      </figcaption>
    </figure>
  );
}

/** The line from the sentence to the picked logo, and the thinner ones to the logos that were left. */
function Lines({ picked, logo }: { picked: number; logo: OrchardLaneLogo }) {
  const others = orchardLaneLogos.map((_, index) => index).filter((index) => index !== picked);
  const last = orchardLaneLogos.length - 1;
  const row = (index: number) => WIDE.tryTop + index * WIDE.tryStep + WIDE.trySize / 2;
  const column = (index: number) => NARROW.tryLeft + index * NARROW.tryStep + NARROW.trySize / 2;
  const wide = fit(logo.box, 15, 11.4);
  const narrow = fit(logo.box, 11, 8.4);
  const rowTop = NARROW.tryTop;
  const rowBottom = rowTop + NARROW.trySize;
  return (
    <>
      <svg className={styles.wideLines} viewBox={`0 0 ${WIDE.width} ${WIDE.height}`} aria-hidden="true">
        <path className={styles.work} d={`M1 0.2V${row(last)}${others.map((i) => `M1 ${row(i)}H1.8`).join("")}`} />
        <path key={`a${picked}`} className={styles.decision} pathLength={1} d={`M1 ${START}V${row(picked)}H1.8`} />
        <path
          key={`b${picked}`}
          className={`${styles.decision} ${styles.decisionNext}`}
          pathLength={1}
          d={`M4.8 ${row(picked)}H6V${WIDE.stage.y}H${WIDE.stage.x - wide.width / 2}`}
        />
      </svg>
      <svg className={styles.narrowLines} viewBox={`0 0 ${NARROW.width} ${NARROW.height}`} aria-hidden="true">
        <path
          className={styles.work}
          d={`M${column(0)} ${NARROW.bus}H${column(last)}${others.map((i) => `M${column(i)} ${NARROW.bus}V${rowTop}`).join("")}`}
        />
        <path
          key={`a${picked}`}
          className={styles.decision}
          pathLength={1}
          d={`M8 ${START}V${NARROW.bus}H${column(picked)}V${rowTop}`}
        />
        <path
          key={`b${picked}`}
          className={`${styles.decision} ${styles.decisionNext}`}
          pathLength={1}
          d={`M${column(picked)} ${rowBottom}V${rowBottom + 0.8}H8V${NARROW.stage.y - narrow.height / 2}`}
        />
      </svg>
    </>
  );
}

/** The picked logo at a large size, with the edges, circles and clear space found in its own picture. */
function MeasuredLogo({ logo }: { logo: OrchardLaneLogo }) {
  const [left, top, right, bottom] = logo.box;
  const width = right - left;
  const height = bottom - top;
  const wide = fit(logo.box, 15, 11.4);
  const narrow = fit(logo.box, 11, 8.4);
  const x = (value: number) => `${((value - left) / width) * 100}%`;
  const y = (value: number) => `${((value - top) / height) * 100}%`;
  const clear = Math.round(height / 4);
  return (
    <div
      className={styles.logo}
      style={
        {
          "--wide-width": wide.width,
          "--wide-height": wide.height,
          "--narrow-width": narrow.width,
          "--narrow-height": narrow.height,
          "--clear-x": `${(-clear / width) * 100}%`,
          "--line": width / wide.width / 24,
        } as CSSProperties
      }
    >
      <svg className={styles.guides} viewBox={`${left} ${top} ${width} ${height}`} aria-hidden="true">
        {logo.guides.map((guide, index) =>
          guide.kind === "circle" ? (
            <circle key={index} pathLength={1} cx={guide.cx} cy={guide.cy} r={guide.r} />
          ) : (
            <path key={index} pathLength={1} d={`M${guide.from.join(" ")}L${guide.to.join(" ")}`} />
          ),
        )}
      </svg>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className={styles.picture}
        src={orchardLaneLogoPicture(logo.id, "large")}
        width={1024}
        height={1024}
        alt={logo.shows}
        fetchPriority="high"
        style={{ width: `${(1024 / width) * 100}%`, left: x(0), top: y(0) }}
      />
      <svg className={styles.outline} viewBox={`${left} ${top} ${width} ${height}`} aria-hidden="true">
        {orchardLaneOutlines[logo.id].map((shape, index) => (
          <path key={index} pathLength={1} d={shape} />
        ))}
      </svg>
      <span className={styles.clearSpace}>
        <span className={styles.note}>{clear} px kept clear</span>
      </span>
      <span className={styles.frame} />
      <span className={styles.chosen}>You picked this one</span>
      <span className={`${styles.size} ${styles.sizeAcross}`}>
        <span className={styles.note}>{width} px</span>
      </span>
      <span className={`${styles.size} ${styles.sizeDown}`}>
        <span className={styles.note}>{height} px</span>
      </span>
      {logo.guides.map((guide, index) => {
        const text = guideNote(guide);
        return text && guide.label ? (
          <span
            key={index}
            className={`${styles.note} ${styles.guideNote}`}
            data-kind={guide.kind}
            style={{ left: x(guide.label[0]), top: y(guide.label[1]) }}
          >
            {text}
          </span>
        ) : null;
      })}
    </div>
  );
}

const guideNote = (guide: LogoGuide) => (guide.kind === "circle" ? `R ${guide.r}` : guide.note);
