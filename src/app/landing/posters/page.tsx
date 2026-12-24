import type { Metadata, Viewport } from "next";
import { PostersPage } from "./posters-page";

// One of five landing pages being compared (docs/landing-posters.md). Nothing in the app links here.
export const metadata: Metadata = {
  title: { absolute: "Embel: bring an idea, leave with a brand" },
  description: "An AI brand studio you talk to. Say what you want to make and leave with a name, a logo and a look.",
};

export const viewport: Viewport = {
  themeColor: "#FFDF1F",
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function PostersLandingPage() {
  return <PostersPage />;
}
