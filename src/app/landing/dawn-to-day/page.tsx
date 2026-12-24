import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { DawnToDay } from "@/components/landing/dawn-to-day/dawn-to-day";

// Roboto Serif at half its width, for the large type (fonts/README.md says how the file was made).
const narrow = localFont({
  src: "../../../components/landing/dawn-to-day/fonts/roboto-serif-narrow.woff2",
  variable: "--font-narrow",
  weight: "200 400",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

export const metadata: Metadata = {
  title: { absolute: "Embel: from one sentence to a complete brand" },
  description:
    "Embel turns one sentence into a complete brand: the strategy, the name, the logo and the files to put it to work.",
  // One of several versions to compare, so search engines leave it out.
  robots: { index: false },
};

// The night sky at the top of the page. The page changes it as the day comes.
export const viewport: Viewport = { themeColor: "#101a3d" };

export default function Page() {
  return (
    <div className={narrow.variable}>
      <DawnToDay />
    </div>
  );
}
