import { landingFooter, questions } from "./copy";
import { face, looks, PAPER, wear, type Letters, type LookId } from "./looks";
import { cx, Headline, Label, Logo, SectionHead, StartFree } from "./parts";
import base from "./landing.module.css";
import s from "./endings.module.css";

/** The same words twice, in the same places: once as they come, once in a look made with Embel. */
export function Compare() {
  return (
    <section
      id="compare"
      data-section="compare"
      className={cx(base.wall, s.compare)}
      style={wear("o2")}
      aria-labelledby="compare-title"
    >
      <SectionHead id="compare-title" strong="Same cider." soft="One of them got dressed." label={<Label look="o2" />}>
        The words are the same on both sides. Only the clothes changed.
      </SectionHead>
      <div className={s.halves}>
        <div className={s.without}>
          <div className={s.poster}>
            <p className={s.posterName}>Orchard Lane Cider</p>
            <p>Grown here, pressed here</p>
          </div>
          <h3>Without Embel</h3>
          <ul>
            <li>A logo borrowed from a slide deck</li>
            <li>Whatever color was open at the time</li>
            <li>A folder called final, final2, final3</li>
          </ul>
        </div>
        <div className={s.with}>
          <div className={s.poster}>
            <Logo name="orchard-chosen" alt="Orchard Lane Cider" />
            <p>Grown here, pressed here</p>
          </div>
          <h3>With Embel</h3>
          <ul>
            <li>A logo picked from six, then adjusted</li>
            <li>Colors and letters chosen to go together</li>
            <li>One download, with the rules inside</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/** One quiet line: what it costs to start, and where the rest is. */
export function Price() {
  const plans = "/plans";
  return (
    <section
      id="price"
      data-section="price"
      className={cx(base.wall, base.quiet)}
      style={wear("k2")}
      aria-labelledby="price-title"
    >
      <Label look="k2" />
      <Headline id="price-title" strong="Free to start." soft="Then from $7.99 a month." />
      <p className={base.quietNote}>
        We left the price tag on. Every plan has all four steps; the paid ones add credits and room for your team.
      </p>
      <a className={cx(base.link, s.plans)} href={plans}>
        See the plans
      </a>
    </section>
  );
}

export function Questions() {
  const { panel } = looks.o3;
  return (
    <section
      id="questions"
      data-section="questions"
      className={s.questions}
      style={wear("o3")}
      aria-labelledby="questions-title"
    >
      <div
        className={cx(base.wall, s.ask)}
        style={
          {
            "--field": panel.bg,
            "--field-strong": panel.pick,
            "--field-soft": panel.text,
            "--field-text": panel.text,
          } as React.CSSProperties
        }
      >
        <Label look="o3" />
        <Headline id="questions-title" strong="Before you" soft="try anything on." />
        <StartFree className={s.askStart} />
      </div>
      <div className={s.answers}>
        {questions.map(({ question, answer }) => (
          <details key={question} name="landing-questions">
            <summary>
              <h3>{question}</h3>
              <span aria-hidden="true" />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Closing() {
  return (
    <section
      id="start"
      data-section="start"
      className={cx(base.wall, base.quiet, s.closing)}
      style={wear("k3")}
      aria-labelledby="start-title"
    >
      <Curtain />
      <Label look="k3" />
      <Headline id="start-title" strong="The fitting room" soft="is free." className={s.closingTitle} />
      <StartFree className={s.closingStart} />
    </section>
  );
}

/** Eight folds in two corals. Whoever is behind them has put on one sock of each of two other brands. */
function Curtain() {
  const socks = [
    { sock: looks.t3.accent, toe: PAPER },
    { sock: looks.k2.accent, toe: looks.k2.primary },
  ];
  return (
    <div className={s.curtain} aria-hidden="true">
      <svg className={s.socks} viewBox="0 0 337 160" preserveAspectRatio="xMidYMax">
        {socks.map(({ sock, toe }, foot) => (
          <g key={sock} transform={`translate(${foot * 180})`}>
            <path d="M100 90h22a35 35 0 0 1 0 70h-22zM0 96v30a34 34 0 0 0 34 34h10V96z" fill={toe} />
            <path d="M0 0h62v90h46v70H34a60 60 0 0 0-34-60z" fill={sock} />
          </g>
        ))}
      </svg>
      <div className={s.folds}>
        {Array.from({ length: 8 }, (_, fold) => (
          <i key={fold} />
        ))}
      </div>
    </div>
  );
}

/** Five letters, five looks. It isn't the logo: the real mark stands with the copyright line under it. */
const letters: readonly { letter: string; look: LookId; font: Letters }[] = [
  { letter: "E", look: "t2", font: "Fraunces" },
  { letter: "m", look: "k1", font: "Manrope" },
  { letter: "b", look: "o2", font: "Lora" },
  { letter: "e", look: "k2", font: "Geist" },
  { letter: "l", look: "o3", font: "Geist Mono" },
];
export function LandingFooter() {
  return (
    <footer className={s.footer}>
      <nav className={s.topics} aria-label="All pages">
        {landingFooter.map(({ topic, links }) => (
          <div key={topic}>
            <h2>{topic}</h2>
            <ul>
              {links.map(({ label, href }) => (
                <li key={href}>
                  <a className={base.link} href={href}>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className={s.letters} aria-hidden="true" translate="no">
        {letters.map(({ letter, look, font }, index) => (
          <span
            key={index}
            style={{ background: looks[look].field.bg, color: looks[look].field.soft, fontFamily: face(font) }}
          >
            {letter}
          </span>
        ))}
      </div>
      <p className={s.end}>
        <span className={base.mark} aria-hidden="true" />© {new Date().getFullYear()} Embel
      </p>
    </footer>
  );
}
