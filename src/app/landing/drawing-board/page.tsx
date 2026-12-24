import type { Metadata, Viewport } from "next";
import { Archivo, JetBrains_Mono } from "next/font/google";
import { DrawingBoardPage } from "@/components/landing/drawing-board/drawing-board-page";

export const metadata: Metadata = {
  title: "From one sentence to a finished brand",
  description:
    "Describe your business. Embel studies the market, finds names, draws the logo and makes the files. You decide at every step.",
};

export const viewport: Viewport = { themeColor: "#F3F4EC", viewportFit: "auto" };

// The headings use Archivo's wide style, so its width axis is included.
const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export default function Page() {
  return <DrawingBoardPage fonts={`${archivo.variable} ${jetbrainsMono.variable}`} />;
}
