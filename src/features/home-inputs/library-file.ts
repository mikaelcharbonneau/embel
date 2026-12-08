import type { AttachmentPolicy } from "@/domain/attachments";

// A Library picture becomes an ordinary attached file (docs/home-prompt-inputs.md): its bytes are read
// from the person's own Library and then travel the same upload as a file from their device, so the
// server checks them exactly as it checks any other attachment.

/** "Kestrel Logo concept 3.png": the brand and the Library's own name for the picture. */
export function libraryFileName(brand: string, name: string, mimeType: string): string {
  const base = `${brand} ${name}`
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  return `${base || "Library image"}.${mimeType === "image/jpeg" ? "jpg" : "png"}`;
}

type Draw = (blob: Blob, mimeType: "image/png" | "image/jpeg") => Promise<Blob | null>;

/** Redraws a picture in the browser. JPEG has no transparency, so it goes on white. */
const drawInBrowser: Draw = async (blob, mimeType) => {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    if (mimeType === "image/jpeg") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, 0.9));
  } finally {
    bitmap.close();
  }
};

/**
 * Returns the picture as a file the attachment policy accepts, or null when it cannot be made to fit.
 * A PNG or JPEG within the size limit is passed on untouched. A WebP is redrawn as PNG, and a picture
 * over the limit as JPEG, when the policy accepts those.
 */
export async function libraryImageFile(
  blob: Blob,
  fileName: (mimeType: string) => string,
  policy: Pick<AttachmentPolicy, "allowedMimeTypes" | "maxFileBytes">,
  draw: Draw = drawInBrowser,
): Promise<File | null> {
  const allows = (type: string) => policy.allowedMimeTypes.some((allowed) => allowed === type);
  const fits = (value: Blob) => value.size > 0 && value.size <= policy.maxFileBytes;
  const file = (value: Blob, type: string) => new File([value], fileName(type), { type });
  if (allows(blob.type) && fits(blob)) return file(blob, blob.type);
  for (const type of ["image/png", "image/jpeg"] as const) {
    if (!allows(type) || (type === blob.type && !fits(blob))) continue;
    const drawn = await draw(blob, type).catch(() => null);
    if (drawn && fits(drawn)) return file(drawn, type);
  }
  return null;
}
