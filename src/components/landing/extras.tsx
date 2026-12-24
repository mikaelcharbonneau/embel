import type { ReactNode } from "react";
import { wear } from "./looks";
import { Arrow, cx, Headline, Label, Logo, Picture, SectionHead } from "./parts";
import base from "./landing.module.css";
import s from "./extras.module.css";

/** A real change to a real logo: before, what was asked, after. Each version is also shown at 96 px, the point of it. */
export function LogoChanges() {
  return (
    <section
      id="logo"
      data-section="logo"
      className={cx(base.wall, s.change)}
      style={wear("k1")}
      aria-labelledby="logo-title"
    >
      <SectionHead id="logo-title" strong="Alterations" soft="are included." label={<Label look="k1" />}>
        Say where it pinches, in plain words, and Embel draws the logo again. This is a real one.
      </SectionHead>
      <div className={s.fitting}>
        <figure className={s.before}>
          <Logo name="kestrel-before" alt="Kestrel Analytics logo with a wing of four thin feathers" />
          <figcaption>
            <Logo name="kestrel-before" alt="" />
            Before
          </figcaption>
        </figure>
        <blockquote className={s.ask}>
          <p>Make the kestrel wing shape simpler and bolder so it reads at small sizes.</p>
          <span>
            <Arrow />
          </span>
        </blockquote>
        <figure className={s.after}>
          <Logo name="kestrel-after" alt="Kestrel Analytics logo with a wing of three broad feathers" />
          <figcaption>
            <Logo name="kestrel-after" alt="" />
            After
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

/** One finished download, laid out: every picture is a file from it, and the list names the rest. */
const packed: readonly { title: string; files: readonly string[] }[] = [
  { title: "Logo", files: ["As you chose it", "Transparent", "One color, for dark backgrounds"] },
  { title: "Social", files: ["Profile picture", "Square and portrait posts", "Two banners"] },
  { title: "Guidelines", files: ["Brand guide", "Color palette", "Links to the typefaces"] },
  { title: "Design system", files: ["Design tokens for CSS", "Design tokens as JSON"] },
];
export function Kit() {
  const third = "(min-width: 1120px) 440px, 60vw";
  return (
    <section
      id="kit"
      data-section="kit"
      className={cx(base.wall, s.kit)}
      style={wear("t1")}
      aria-labelledby="kit-title"
    >
      <SectionHead id="kit-title" strong="Goes with everything" soft="you own." label={<Label look="t1" />}>
        One download has the lot. These pictures are files from a real one.
      </SectionHead>
      <div className={s.files}>
        <Picture
          name="kit-tidewild-portrait"
          widths={[480, 960]}
          width={1080}
          height={1350}
          sizes={third}
          alt="A portrait post for Tidewild Hot Sauce: the logo, and Wild heat from the coast in red."
        />
        <Picture
          name="kit-tidewild-square"
          widths={[480, 960]}
          width={1080}
          height={1080}
          sizes={third}
          alt="The same post as a square."
        />
        <Picture
          name="kit-tidewild-profile"
          widths={[480, 960]}
          width={1024}
          height={1024}
          sizes={third}
          alt="A profile picture with the Tidewild logo."
        />
      </div>
      <div className={s.filesWide}>
        <div className={s.reversed}>
          <Logo name="tidewild-chosen" alt="The Tidewild logo in one color, for dark backgrounds" />
        </div>
        <Picture
          name="kit-tidewild-banner"
          widths={[840, 1500]}
          width={1500}
          height={500}
          sizes="(min-width: 1120px) 830px, 100vw"
          alt="A wide banner with the logo and the slogan."
        />
      </div>
      <dl className={s.packed}>
        {packed.map(({ title, files }) => (
          <div key={title}>
            <dt>{title}</dt>
            {files.map((file) => (
              <dd key={file}>{file}</dd>
            ))}
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The guidelines as what they are: a care label. The rules are the ones Embel writes in every brand guide. */
const care: readonly { rule: string; show: ReactNode }[] = [
  { rule: "Don’t stretch or squeeze it.", show: <Logo name="tidewild-chosen" alt="" className={s.stretched} /> },
  { rule: "Don’t fade it or change its colors.", show: <Logo name="tidewild-chosen" alt="" className={s.faded} /> },
  {
    rule: "Don’t place it on a busy picture.",
    show: (
      <span className={s.busy}>
        <Logo name="tidewild-chosen" alt="" />
      </span>
    ),
  },
  {
    rule: "Keep a quarter of its height free on every side.",
    show: (
      <span className={s.space}>
        <Logo name="tidewild-chosen" alt="" />
      </span>
    ),
  },
  { rule: "96 px wide, or more.", show: <Logo name="tidewild-chosen" alt="" className={s.smallest} /> },
];
export function Care() {
  return (
    <section
      id="care"
      data-section="care"
      className={cx(base.wall, s.care)}
      style={wear("t3")}
      aria-labelledby="care-title"
    >
      <div className={s.careText}>
        <Headline id="care-title" strong="It comes with" soft="care instructions." />
        <p>
          Embel writes the brand guidelines from the choices you made: every color with its code, which letters go
          where, and what never to do to the logo.
        </p>
      </div>
      <div className={s.careLabel}>
        <p translate="no">
          <strong>Tidewild Hot Sauce</strong>
          <span>Graphic heat</span>
        </p>
        <ul>
          {care.map(({ rule, show }) => (
            <li key={rule}>
              <span className={s.show} aria-hidden="true">
                {show}
              </span>
              {rule}
            </li>
          ))}
        </ul>
        <p className={s.careMade}>Made with Embel</p>
      </div>
    </section>
  );
}
