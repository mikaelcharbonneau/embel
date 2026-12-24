import type { CSSProperties, ReactNode } from "react";
import { STEP_CREDITS } from "@/domain/step-credits";
import {
  orchardLane,
  orchardLaneChoices as choices,
  orchardLaneFiles,
  orchardLaneLogoPicture,
  orchardLaneLogos,
} from "./orchard-lane";
import page from "./page.module.css";
import styles from "./how-it-works.module.css";

// The drawing is 28 grid squares wide with one square of margin; options sit half a square apart.
const SHEET = 28;
const GAP = 0.5;
const GROUP = 3.6;
const BUS = 2.5;

const columnWidth = (count: number) => (SHEET - 2 - GAP * (count - 1)) / count;
/** Where the line meets option `index` of `count`, in squares from the left. */
const middle = (index: number, count: number) => 1 + index * (columnWidth(count) + GAP) + columnWidth(count) / 2;

const squares = (values: Record<string, number>) => values as CSSProperties;

/** Credits for one complete pass through a step of the journey, as the Plans page counts them. */
const stepCredits = (step: string) =>
  STEP_CREDITS.filter((row) => row.inCompleteBrand && row.step.startsWith(step)).reduce(
    (total, row) => total + row.credits,
    0,
  );

export function HowItWorks() {
  const audience = middle(1, 3);
  const positioning = middle(0, 3);
  const personality = middle(2, 3);
  const name = 1 + 26 * 0.37;
  const slogan = middle(1, 3);
  const logo = middle(2, 6);
  const direction = 1 + (columnWidth(3) * 2 + GAP) / 2;
  return (
    <section id="how-it-works" className={page.section}>
      <div className={page.head}>
        <h2 className={page.heading}>Follow the orange line</h2>
        <p className={page.lead}>
          It runs through every decision behind {orchardLane.name}, from the sentence to the files.
        </p>
      </div>
      <ol className={styles.steps}>
        <Step
          title="Strategy"
          credits={stepCredits("Strategy ·")}
          embel="Looks up your competitors. Then suggests who to speak to first and what to stand for."
          you="Pick what fits, or answer in your own words."
        >
          <p className={styles.start}>Your sentence</p>
          <p className={`${styles.aside} ${styles.wideAside}`} aria-hidden="true">
            Real companies, so their names are covered here.
          </p>
          <Question from={14} to={[middle(0, 3), middle(1, 3)]} count={3}>
            Which competitors should we keep in mind?
          </Question>
          <ul className={styles.options}>
            {choices.competitors.map((text, index) => (
              <li key={text} data-picked={index < 2 || undefined}>
                <span className={styles.covered} style={squares({ "--name": [5.4, 4.6, 3.8][index]! })} />
                {text}
              </li>
            ))}
          </ul>
          <p className={`${styles.aside} ${styles.narrowAside}`}>Real companies, so their names are covered here.</p>
          <Question from={[middle(0, 3), middle(1, 3)]} to={[audience]} count={3}>
            Who should the brand speak to first?
          </Question>
          <Options options={choices.audiences} picked={1} />
          <Question from={audience} to={[positioning]} count={3}>
            Which positioning fits best?
          </Question>
          <Options options={choices.positionings} picked={0} />
          <Line at={positioning} />
        </Step>

        <Step
          title="Voice"
          credits={stepCredits("Voice ·")}
          embel="Suggests personalities, up to 100 names in one go, and slogans."
          you="Keep one of each. The slogan is optional."
        >
          <Question from={positioning} to={[personality]} count={3}>
            Which personality feels right?
          </Question>
          <Options options={choices.personalities} picked={2} />
          <div className={styles.names} style={squares({ "--from": personality, "--at": name })}>
            <svg className={styles.connector} viewBox={`0 0 ${SHEET} 6`} aria-hidden="true">
              <path
                className={styles.work}
                d={Array.from({ length: 101 }, (_, tick) => {
                  const x = 1 + tick * 0.26;
                  return `M${x.toFixed(2)} 3.6V${tick % 10 === 0 ? 2.5 : 3}`;
                }).join("")}
              />
              <path className={styles.work} d="M1 3.6H27" />
              <path className={styles.decision} pathLength={1} d={`M${personality} 0V1.7H${name}V6`} />
            </svg>
            <p className={styles.question}>Up to 100 names, one tick each</p>
          </div>
          <p className={styles.name}>{orchardLane.name}</p>
          <Question from={name} to={[slogan]} count={3}>
            Which slogan do you like?
          </Question>
          <Options options={choices.slogans.map((title) => ({ title }))} picked={1} />
          <Line at={slogan} />
        </Step>

        <Step
          title="Identity"
          credits={stepCredits("Identity ·")}
          embel="Draws six logos, then three visual directions around the one you keep."
          you="Choose a logo and a direction. Ask for changes until the logo is right."
        >
          <Question from={slogan} to={[logo]} count={6}>
            Six logos
          </Question>
          <ul className={`${styles.options} ${styles.logos}`}>
            {orchardLaneLogos.map(({ id, shows }, index) => (
              <li key={id} data-picked={index === 2 || undefined}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={orchardLaneLogoPicture(id, "small")} width={320} height={320} alt={shows} loading="lazy" />
              </li>
            ))}
          </ul>
          <Question from={logo} to={[direction]} count={3} others={[middle(2, 3)]}>
            Three directions, all with that logo
          </Question>
          <ul className={styles.directions}>
            {[
              "Deep green and apple red, with apple branches, a bottle label, a wooden crate and a chalkboard menu",
              "Dark red and parchment, with a serif typeface and a gift box",
              "Lake blue and golden yellow, with bold apple slices and a can",
            ].map((shows, index) => (
              <li key={shows} data-picked={index === 0 || undefined}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/landing/drawing-board/orchard-lane-direction-${index + 1}.webp`}
                  width={index === 0 ? 1024 : 480}
                  height={index === 0 ? 1024 : 480}
                  alt={shows}
                  loading="lazy"
                />
              </li>
            ))}
          </ul>
          <Line at={direction} />
        </Step>

        <Step
          title="Assets"
          credits={0}
          embel="Turns your direction into files, with guidelines and design tokens."
          you="Download them. They are yours to use, also for business."
        >
          <Line at={direction} />
          <div className={styles.files}>
            <p className={styles.filesNote}>All yours, drawn here at one scale</p>
            {orchardLaneFiles.map((column, index) => (
              <ul key={index}>
                {column.map(({ name: file, width, height, picture, on }) => (
                  <li key={file} style={squares({ "--w": width, "--h": height })}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={picture} width={width} height={height} alt="" loading="lazy" style={{ background: on }} />
                    <span>{file}</span>
                    <span className={styles.measure}>
                      {width} × {height}
                    </span>
                  </li>
                ))}
              </ul>
            ))}
            <ul className={styles.documents}>
              <li>Brand guidelines</li>
              <li>Color codes</li>
              <li>Font links</li>
              <li>Design tokens</li>
            </ul>
          </div>
        </Step>
      </ol>
    </section>
  );
}

function Step({
  title,
  credits,
  embel,
  you,
  children,
}: {
  title: string;
  credits: number;
  embel: string;
  you: string;
  children: ReactNode;
}) {
  return (
    <li className={styles.step}>
      <div className={styles.text}>
        <h3>{title}</h3>
        <dl>
          <dt>Embel</dt>
          <dd>{embel}</dd>
          <dt data-you>You</dt>
          <dd>{you}</dd>
        </dl>
        <p className={styles.credits}>{credits === 0 ? "No credits" : `${credits} credits`}</p>
      </div>
      <div className={styles.sheet}>{children}</div>
    </li>
  );
}

/** A question, the thin lines to every option and the orange one to what was picked. */
function Question({
  from,
  to,
  count,
  others,
  children,
}: {
  from: number | number[];
  to: number[];
  count: number;
  /** Where the options that were left are, when they aren't evenly spread. */
  others?: number[];
  children: ReactNode;
}) {
  const starts = Array.isArray(from) ? from : [from];
  const all = others ? [...others, ...to] : Array.from({ length: count }, (_, index) => middle(index, count));
  const left = all.filter((x) => !to.some((picked) => Math.abs(picked - x) < 0.01));
  const start = Math.max(...starts);
  const paths = starts.flatMap((x) => to.map((end) => `M${x} 0V${BUS}H${end}V${GROUP}`));
  return (
    <div className={styles.group} data-side={start > 18 ? "left" : "right"} style={squares({ "--from": start })}>
      <svg className={styles.connector} viewBox={`0 0 ${SHEET} ${GROUP}`} aria-hidden="true">
        <path
          className={styles.work}
          d={`M${Math.min(...all)} ${BUS}H${Math.max(...all)}${left.map((x) => `M${x} ${BUS}V${GROUP}`).join("")}`}
        />
        {paths.map((d) => (
          <path key={d} className={styles.decision} pathLength={1} d={d} />
        ))}
      </svg>
      <p className={styles.question}>{children}</p>
    </div>
  );
}

function Options({ options, picked }: { options: { title: string; text?: string }[]; picked: number }) {
  return (
    <ul className={styles.options}>
      {options.map(({ title, text }, index) => (
        <li key={title} data-picked={index === picked || undefined}>
          <strong>{title}</strong>
          {text}
        </li>
      ))}
    </ul>
  );
}

/** The line on its way to the next part of the drawing. */
function Line({ at }: { at: number }) {
  return <span className={styles.line} style={squares({ "--from": at })} aria-hidden="true" />;
}
