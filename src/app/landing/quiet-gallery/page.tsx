import type { Metadata, Viewport } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import { QuietGalleryPage } from "@/components/landing/quiet-gallery/quiet-gallery-page";
import { hero } from "@/components/landing/quiet-gallery/words";

const title = "Embel: a whole brand, from one idea";

export const metadata: Metadata = {
  title: { absolute: title },
  description: hero.text,
  openGraph: { type: "website", siteName: "Embel", title, description: hero.text },
  twitter: { card: "summary_large_image", title, description: hero.text },
  // One of several versions to compare, so search engines leave it out.
  robots: { index: false },
};

// The page is white from edge to edge, the browser's own bars included.
export const viewport: Viewport = { themeColor: "#FFFFFF", viewportFit: "cover", interactiveWidget: "resizes-content" };

// The page's one typeface. next/font serves it from Embel itself.
const schibsted = Schibsted_Grotesk({ subsets: ["latin", "latin-ext"], display: "swap" });

export default function Page() {
  return <QuietGalleryPage font={schibsted.className} />;
}
