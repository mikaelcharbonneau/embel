import {
  Archivo,
  Bricolage_Grotesque,
  Fraunces,
  Gloock,
  Instrument_Serif,
  JetBrains_Mono,
  Outfit,
  Red_Hat_Display,
  Space_Grotesk,
  Syne,
  Unbounded,
  Young_Serif,
} from "next/font/google";

/**
 * The typefaces of the name previews (name-style.tsx). next/font downloads them at build time and serves them from
 * this site, so the browser never asks Google. Each call lists only the weight and style its name style uses, and
 * its options are written out in full because next/font reads them at build time.
 *
 * This module is loaded on demand, by `useNameFontClasses`, the first time a name is shown in its style: its font
 * rules are not part of any page's own stylesheet, and `preload: false` keeps the files out of every page's preload
 * list. A browser then fetches a font file only when a name on screen uses it. Nothing else may import this module.
 */
const syne = Syne({
  weight: "700",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-syne",
});
const instrumentSerif = Instrument_Serif({
  weight: "400",
  style: "italic",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-instrument-serif",
});
const unbounded = Unbounded({
  weight: "600",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-unbounded",
});
const spaceGrotesk = Space_Grotesk({
  weight: "700",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-space-grotesk",
});
const fraunces = Fraunces({
  weight: "600",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-fraunces",
});
// The expanded width needs the width axis, which next/font offers only together with the whole weight range.
const archivo = Archivo({
  axes: ["wdth"],
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-archivo",
});
const jetbrainsMono = JetBrains_Mono({
  weight: "500",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-jetbrains-mono",
});
const bricolageGrotesque = Bricolage_Grotesque({
  weight: "700",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-bricolage-grotesque",
});
const youngSerif = Young_Serif({
  weight: "400",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-young-serif",
});
const outfit = Outfit({
  weight: "300",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-outfit",
});
const redHatDisplay = Red_Hat_Display({
  weight: "900",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-red-hat-display",
});
const gloock = Gloock({
  weight: "400",
  subsets: ["latin", "latin-ext"],
  display: "swap",
  preload: false,
  variable: "--name-font-gloock",
});

/** One class per typeface; each sets that typeface's `--name-font-…` variable on the element that carries it. */
export const nameFontClasses = [
  syne,
  instrumentSerif,
  unbounded,
  spaceGrotesk,
  fraunces,
  archivo,
  jetbrainsMono,
  bricolageGrotesque,
  youngSerif,
  outfit,
  redHatDisplay,
  gloock,
]
  .map((font) => font.variable)
  .join(" ");
