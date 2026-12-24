import type { Metadata, Viewport } from "next";
import { LandingPage } from "@/components/landing/landing-page";

export const metadata: Metadata = {
  title: { absolute: "Embel: from an idea to a finished brand" },
  description:
    "Describe your idea in a sentence. Embel works out the strategy, the words, the logo and the look with you, then hands you the files.",
};
export const viewport: Viewport = {
  themeColor: "#F2F2F0",
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function WelcomePage() {
  return <LandingPage />;
}
