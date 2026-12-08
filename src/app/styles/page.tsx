import type { Metadata } from "next";
import { StylesGallery } from "@/components/styles/styles-gallery";

export const metadata: Metadata = { title: "Styles" };
export default function StylesPage() {
  return <StylesGallery />;
}
