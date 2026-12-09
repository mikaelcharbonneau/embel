import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { Instrument_Sans } from "next/font/google";
import { AppShell } from "@/components/workspace/app-shell";
import { siteDescription as description, siteTitle as title } from "./_brand/brand";
// The design system comes first; the older stylesheets after it are retired screen by screen.
import "@/styles/embel/tokens.css";
import "@/styles/embel/components.css";
import "@/styles/embel/app.css";
import "@/styles/globals.css";
import "@/styles/project-naming.css";
import "@/styles/assets.css";
import "@/styles/identity-references.css";
import "@/styles/identity.css";
import "@/styles/concept-shell.css";
import "@/styles/home-concept.css";
import "@/styles/assets-guided.css";
import "@/styles/settings-guided.css";
import "@/styles/auth-guided.css";
import "@/styles/project-workspace.css";
import "@/styles/guided-interview.css";
import "@/styles/guided-conversation.css";
import "@/styles/journey-conversation.css";
import "@/styles/legal.css";

// Icons and the social preview image come from the file conventions beside this
// layout: icon.svg, apple-icon.tsx and opengraph-image.tsx.
export const metadata: Metadata = {
  title: { default: title, template: "%s · Embel" },
  description,
  openGraph: { type: "website", siteName: "Embel", title, description },
  twitter: { card: "summary_large_image", title, description },
  robots: { index: false, follow: false },
};

// The browser chrome matches the page canvas (--color-bg-canvas, neutral-50 in the design system).
// On phones the page paints edge to edge (viewportFit) and pads its content back with env(safe-area-inset-*): without
// "cover" those insets are all 0. On Android the keyboard shrinks the page (interactiveWidget), so the reply box and
// bottom sheets stay above it. Zoom is never disabled: text fields are 16 px so iOS has no reason to zoom into them.
export const viewport: Viewport = {
  themeColor: "#F7F7F5",
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

// Instrument Sans is the display face (text-display, text-title-xl, text-title-lg); next/font self-hosts it.
const instrumentSans = Instrument_Sans({
  subsets: ["latin", "latin-ext"],
  variable: "--font-instrument-sans",
  display: "swap",
});

export default function RootLayout({ children, auth }: { children: React.ReactNode; auth: React.ReactNode }) {
  return (
    // The shell's first-paint script marks a returning account on this element (shell-hints.tsx).
    <html lang="en" className={`${GeistSans.variable} ${instrumentSans.variable}`} suppressHydrationWarning>
      <body>
        <AppShell auth={auth}>{children}</AppShell>
      </body>
    </html>
  );
}
