import { Fraunces, Geist_Mono, Hanken_Grotesk, Lora, Manrope } from "next/font/google";

/**
 * The typefaces of the landing page. Its own text is always Hanken Grotesk; every headline borrows the letters of the
 * brand its section wears (looks.ts), which are the same open typefaces Embel's creative directions use. Geist is
 * already on the page: the root layout loads it. Only the two the first screen starts with are preloaded.
 */
const hanken = Hanken_Grotesk({ subsets: ["latin"], display: "swap", variable: "--face-hanken" });
const fraunces = Fraunces({ weight: "600", subsets: ["latin"], display: "swap", variable: "--face-fraunces" });
const manrope = Manrope({ subsets: ["latin"], display: "swap", preload: false, variable: "--face-manrope" });
const lora = Lora({ subsets: ["latin"], display: "swap", preload: false, variable: "--face-lora" });
const geistMono = Geist_Mono({ subsets: ["latin"], display: "swap", preload: false, variable: "--face-geist-mono" });

export const landingFontClasses = [hanken, fraunces, manrope, lora, geistMono].map((font) => font.variable).join(" ");
