/*
 * The landing page's pictures (docs/landing-quiet-gallery.md says how each was made). The brands, their logos and the app
 * screens are real Embel results; the photographs were staged for this page with an image model.
 */
import appIdentity from "./pictures/app-identity.webp";
import appIdentityPhone from "./pictures/app-identity-phone.webp";
import appLogo from "./pictures/app-logo.webp";
import appLogoPhone from "./pictures/app-logo-phone.webp";
import appName from "./pictures/app-name.webp";
import appNamePhone from "./pictures/app-name-phone.webp";
import appStrategy from "./pictures/app-strategy.webp";
import appStrategyPhone from "./pictures/app-strategy-phone.webp";
import blank from "./pictures/blank.jpg";
import cup from "./pictures/cup.jpg";
import dimble from "./pictures/dimble.jpg";
import hero from "./pictures/hero.jpg";
import heroPhone from "./pictures/hero-phone.jpg";
import nightshelf from "./pictures/nightshelf.jpg";
import patch from "./pictures/patch.jpg";
import planFree from "./pictures/plan-free.jpg";
import planPro from "./pictures/plan-pro.jpg";
import planStudio from "./pictures/plan-studio.jpg";
import quettleBoard from "./pictures/quettle-board.webp";
import raft from "./pictures/raft.jpg";
import regrind from "./pictures/regrind.jpg";
import regrindDirection1 from "./pictures/regrind-direction-1.webp";
import regrindDirection2 from "./pictures/regrind-direction-2.webp";
import regrindDirection3 from "./pictures/regrind-direction-3.webp";
import step1 from "./pictures/step-1.jpg";
import step2 from "./pictures/step-2.jpg";
import step3 from "./pictures/step-3.jpg";
import step4 from "./pictures/step-4.jpg";
import step5 from "./pictures/step-5.jpg";
import whisken from "./pictures/whisken.jpg";

/** Below this, the soft light on plain sets breaks into blocks (next.config.ts allows it). */
export const PICTURE_QUALITY = 95;

export const heroPictures = { wide: hero, tall: heroPhone };
export const appScreens = {
  strategy: { wide: appStrategy, tall: appStrategyPhone },
  name: { wide: appName, tall: appNamePhone },
  logo: { wide: appLogo, tall: appLogoPhone },
  identity: { wide: appIdentity, tall: appIdentityPhone },
} as const;
export const examplePictures = { raft, patch, regrind, dimble, whisken, nightshelf } as const;
export const stepPictures = [step1, step2, step3, step4, step5] as const;
export const planPictures = { free: planFree, pro: planPro, studio: planStudio } as const;
/** The kept direction first, then the two others. */
export const directionPictures = [regrindDirection2, regrindDirection1, regrindDirection3] as const;
export { blank, cup, quettleBoard };
