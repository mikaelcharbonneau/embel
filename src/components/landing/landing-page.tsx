import { Closing, Compare, LandingFooter, Price, Questions } from "./endings";
import { Examples } from "./examples";
import { Care, Kit, LogoChanges } from "./extras";
import { landingFontClasses } from "./landing-fonts";
import { Hero } from "./hero";
import { Jobs } from "./jobs";
import { Names } from "./names";
import { cx } from "./parts";
import { Rail } from "./rail";
import { Steps } from "./steps";
import { WearsProvider } from "./wears";
import s from "./landing.module.css";

/** One of five landing pages built to be compared (docs/landing-outfits.md). It lives outside the app's shell. */
export function LandingPage() {
  return (
    <div className={cx(s.page, landingFontClasses)}>
      <a className={s.skip} href="#main">
        Skip to content
      </a>
      <WearsProvider>
        <Rail />
        <main id="main" tabIndex={-1} className={s.main}>
          <Hero />
          <Jobs />
          <Steps />
          <Names />
          <LogoChanges />
          <Kit />
          <Care />
          <Examples />
          <Compare />
          <Price />
          <Questions />
          <Closing />
        </main>
        <LandingFooter />
      </WearsProvider>
    </div>
  );
}
