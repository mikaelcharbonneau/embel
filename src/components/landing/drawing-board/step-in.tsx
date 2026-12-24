"use client";

import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import page from "./page.module.css";
import styles from "./step-in.module.css";

export type Seats = { plan: string; members: number };

type Feature = { id: string; tab: string; title: string; text: ReactNode; drawing: ReactNode };

/** Four ways to take part, as tabs over one large drawing. */
export function StepIn({ seats }: { seats: Seats[] }) {
  const [open, setOpen] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const features: Feature[] = [
    {
      id: "change",
      tab: "Ask for a change",
      title: "Say what should be different",
      text: "Write it the way you would to a designer. Embel redraws the logo you picked and keeps the one before, so you can always go back.",
      drawing: <ChangeDrawing />,
    },
    {
      id: "talk",
      tab: "Talk or show",
      title: "Talk instead of typing",
      text: "Describe your idea out loud, or add up to five files, such as a photo of your shop or notes you already have.",
      drawing: <TalkDrawing />,
    },
    {
      id: "check",
      tab: "Check a name",
      title: "Look before you keep a name",
      text: "Embel runs quick checks on any name you like. They can miss things and they reserve nothing, so search the official registers before you launch.",
      drawing: <CheckDrawing />,
    },
    {
      id: "together",
      tab: "Work together",
      title: "Bring in other people",
      text: "Everyone in a workspace shares the same brands and credits. Invite people by email, or with a link that works for seven days.",
      drawing: <SeatsDrawing seats={seats} />,
    },
  ];

  const move = (event: KeyboardEvent, index: number) => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: features.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = (next + features.length) % features.length;
    setOpen(target);
    tabs.current[target]?.focus();
  };

  return (
    <section id="step-in" className={page.section}>
      <div className={page.head}>
        <h2 className={page.heading}>Step in at any point</h2>
        <p className={page.lead}>Embel moves quickly, but nothing is final until you say so.</p>
      </div>
      <div className={styles.tabs} role="tablist" aria-label="Ways to step in">
        {features.map(({ id, tab }, index) => (
          <button
            key={id}
            ref={(element) => {
              tabs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`step-in-tab-${id}`}
            aria-controls={`step-in-${id}`}
            aria-selected={index === open}
            tabIndex={index === open ? 0 : -1}
            onClick={() => setOpen(index)}
            onKeyDown={(event) => move(event, index)}
          >
            {tab}
          </button>
        ))}
      </div>
      {features.map(({ id, title, text, drawing }, index) => (
        <div
          key={id}
          role="tabpanel"
          id={`step-in-${id}`}
          aria-labelledby={`step-in-tab-${id}`}
          className={styles.panel}
          hidden={index !== open}
        >
          <div className={styles.text}>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
          <div className={styles.drawing}>{drawing}</div>
        </div>
      ))}
    </section>
  );
}

/** The logo before and after one real request. Sizes are measured in the pictures (1024 x 1024). */
const versions = [
  { label: "Before", file: "kestrel-before", left: 17, top: 406, width: 978, height: 216, shows: "a thin wing" },
  { label: "After", file: "kestrel-after", left: 46, top: 364, width: 925, height: 272, shows: "a wider, bolder wing" },
];

function ChangeDrawing() {
  return (
    <div className={styles.change}>
      <p className={styles.said}>
        <span>You wrote</span>
        Make the kestrel wing shape simpler and bolder so it reads at small sizes.
      </p>
      {versions.map(({ label, file, left, top, width, height, shows }) => (
        <div key={file} className={styles.version} data-after={label === "After" || undefined}>
          <span className={styles.label}>{label}</span>
          <span className={styles.wing} style={{ "--w": width, "--h": height } as CSSProperties}>
            <span className={styles.measure}>
              <span>
                {height}
                <span className={styles.unit}> px</span>
              </span>
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/landing/drawing-board/${file}.webp`}
              width={1024}
              height={1024}
              alt={`${label}: the Kestrel Analytics logo with ${shows}`}
              loading="lazy"
              style={{
                width: `${(1024 / width) * 100}%`,
                left: `${(-left / width) * 100}%`,
                top: `${(-top / height) * 100}%`,
              }}
            />
          </span>
          <span className={styles.small}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/landing/drawing-board/${file}.webp`} width={1024} height={1024} alt="" loading="lazy" />
            <span className={styles.label}>96 px wide</span>
          </span>
        </div>
      ))}
    </div>
  );
}

// The height of each bar of the voice line, in tenths.
const VOICE = [
  2, 3, 6, 4, 8, 10, 7, 5, 3, 6, 9, 7, 4, 2, 1, 1, 3, 5, 8, 6, 9, 10, 6, 4, 7, 5, 3, 2, 4, 6, 3, 1, 1, 2, 5, 7, 4, 8, 9,
  6, 3, 5, 7, 10, 8, 5, 3, 1, 1, 4, 6, 9, 7, 5, 6, 3, 2, 1,
];

function TalkDrawing() {
  return (
    <div className={styles.talk}>
      <div className={styles.said}>
        <span>You said</span>
        We bake sourdough in a small shop by the harbor, and we want to start selling to cafés.
        <svg className={styles.voice} viewBox={`0 0 ${VOICE.length * 2 - 1} 10`} aria-hidden="true">
          <path d={VOICE.map((height, index) => `M${index * 2 + 0.5} ${5 - height / 2}V${5 + height / 2}`).join("")} />
        </svg>
      </div>
      <ul className={styles.attached}>
        <li>
          <span>
            <svg viewBox="0 0 48 36" aria-hidden="true">
              <path d="M1 1H47V35H1ZM1 28L15 15L25 25L32 19L47 31" />
              <circle cx="35" cy="10" r="4" />
            </svg>
          </span>
          The shop
        </li>
        <li>
          <span>
            <svg viewBox="0 0 48 36" aria-hidden="true">
              <path d="M10 1H38V35H10ZM15 9H33M15 15H33M15 21H33M15 27H26" />
            </svg>
          </span>
          Our notes
        </li>
        {[3, 4, 5].map((slot) => (
          <li key={slot} data-empty aria-hidden="true">
            <span>{slot}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CheckDrawing() {
  return (
    <div className={styles.check}>
      <p className={styles.checked}>Orchard Lane Cider</p>
      <svg className={styles.fan} viewBox="0 0 30 4" preserveAspectRatio="none" aria-hidden="true">
        <path d="M15 0V2M5 4V2H25V4M15 2V4" vectorEffect="non-scaling-stroke" />
      </svg>
      <ul>
        <li>
          <strong>Domains</strong>
          With .com, .ca and any other ending you choose
        </li>
        <li>
          <strong>Social handles</strong>
          On Instagram, TikTok, YouTube, X and LinkedIn
        </li>
        <li>
          <strong>Trademarks</strong>
          In some registers, with links to the official searches
        </li>
      </ul>
    </div>
  );
}

function SeatsDrawing({ seats }: { seats: Seats[] }) {
  return (
    <dl className={styles.seats}>
      {seats.map(({ plan, members }) => (
        <div key={plan}>
          <dt>{plan}</dt>
          <dd>
            <span className={styles.people} aria-hidden="true">
              {Array.from({ length: members }, (_, index) => (
                <svg key={index} viewBox="0 0 24 24">
                  <circle cx="12" cy="8" r="4.5" />
                  <path d="M2.5 23C2.5 17.5 6.7 15 12 15S21.5 17.5 21.5 23" />
                </svg>
              ))}
            </span>
            {members === 1 ? "Just you" : `You and ${members - 1} others`}
          </dd>
        </div>
      ))}
    </dl>
  );
}
