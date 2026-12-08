import type { Metadata } from "next";
import { StylesGallery } from "@/components/styles/styles-gallery";

export const metadata: Metadata = { title: "Create a custom style" };
export default function NewStylePage() {
  return <StylesGallery creating />;
}
