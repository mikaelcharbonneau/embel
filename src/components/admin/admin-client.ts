import type { z } from "zod";
import { uploadedInspirationImageSchema, type InspirationSection } from "@/domain/inspiration";
import {
  adminInspirationSchema,
  INSPIRATION_UPLOAD_MAX_BYTES,
  INSPIRATION_UPLOAD_TYPES,
  type AddInspiration,
  type BulkUpdateInspiration,
  type UpdateInspiration,
} from "@/domain/inspiration-admin";

/** A failed admin request, with the sentence to show. */
export class AdminRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "AdminRequestError";
  }
}
function sentence(status: number) {
  if (status === 401) return "Sign in again to continue.";
  if (status === 404) return "This is not available to this account.";
  if (status === 409) return "This changed while you were working. Check the latest version and try again.";
  if (status === 413) return "This image is too large. Use one under 4 MB.";
  if (status === 422) return "This could not be saved. Check the details and the image file.";
  return "This could not be completed. Check your connection and try again.";
}
async function request<T extends z.ZodType>(schema: T, path: string, init?: RequestInit): Promise<z.output<T>> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: { Accept: "application/json", ...init?.headers },
    });
  } catch {
    throw new AdminRequestError(0, sentence(0));
  }
  if (!response.ok) throw new AdminRequestError(response.status, sentence(response.status));
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new AdminRequestError(502, sentence(502));
  return parsed.data;
}
const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});

export const readAdminInspiration = (signal?: AbortSignal) =>
  request(adminInspirationSchema, "/api/admin/inspiration", { signal });
export const addAdminInspiration = (input: AddInspiration) =>
  request(adminInspirationSchema, "/api/admin/inspiration", json("POST", input));
export const updateAdminInspiration = (referenceId: string, input: UpdateInspiration) =>
  request(adminInspirationSchema, `/api/admin/inspiration/${referenceId}`, json("PATCH", input));
export const updateAdminInspirations = (input: BulkUpdateInspiration) =>
  request(adminInspirationSchema, "/api/admin/inspiration", json("PATCH", input));

/** A picture over the upload limit is scaled down in the browser first (WebP keeps transparency). */
async function fitUpload(file: File): Promise<Blob> {
  if (file.size <= INSPIRATION_UPLOAD_MAX_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file);
    for (const width of [2400, 1600]) {
      const scale = Math.min(1, width / bitmap.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.92));
      if (blob?.type === "image/webp" && blob.size <= INSPIRATION_UPLOAD_MAX_BYTES) return blob;
    }
  } catch {
    // Not a picture this browser can read: the size message below still applies.
  }
  throw new AdminRequestError(413, sentence(413));
}
export async function uploadAdminInspirationImage(file: File, section: InspirationSection) {
  if (!(INSPIRATION_UPLOAD_TYPES as readonly string[]).includes(file.type))
    throw new AdminRequestError(422, "Use a PNG, JPEG or WebP image.");
  const body = await fitUpload(file);
  return request(uploadedInspirationImageSchema, `/api/admin/inspiration/images?section=${section}`, {
    method: "POST",
    body,
    headers: { "Content-Type": body.type },
  });
}
export const adminError = (error: unknown) =>
  error instanceof AdminRequestError ? error.message : "This could not be completed. Try again.";
