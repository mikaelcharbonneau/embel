import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { StylesGallery } from "@/components/styles/styles-gallery";

// The style's name is only read for a member of its workspace in the browser, so the tab names the page instead.
export const metadata: Metadata = { title: "Custom style" };
export default async function StylePage({ params }: { params: Promise<{ styleId: string }> }) {
  const { styleId } = await params;
  const id = z.uuid().safeParse(styleId);
  if (!id.success) notFound();
  return <StylesGallery key={id.data} openStyleId={id.data.toLowerCase()} />;
}
