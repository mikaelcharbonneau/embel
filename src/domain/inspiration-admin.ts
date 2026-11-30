import { z } from "zod";
import {
  INSPIRATION_TEXT_LIMITS,
  inspirationCatalogStateSchema,
  inspirationOverridesSchema,
  uploadedInspirationImageSchema,
} from "./inspiration";

/** The largest image an admin may upload. Vercel Functions accept request bodies up to 4.5 MB. */
export const INSPIRATION_UPLOAD_MAX_BYTES = 4_000_000;
export const INSPIRATION_UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
const PARTS = ["logo", "colors", "typefaces", "socials", "visuals"] as const;
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value), "Unsupported control character");

/** What an admin sends to add an entry. Each image was uploaded first and is named by its content hash. */
export const addInspirationSchema = z
  .strictObject({
    kind: z.enum(["brand", "logo"]),
    brand: text(INSPIRATION_TEXT_LIMITS.brand),
    description: text(INSPIRATION_TEXT_LIMITS.description).optional(),
    tags: z.array(text(40)).max(8),
    parts: z
      .array(
        z.strictObject({
          part: z.enum(PARTS),
          description: text(INSPIRATION_TEXT_LIMITS.part).optional(),
          image: uploadedInspirationImageSchema,
        }),
      )
      .min(1)
      .max(5),
  })
  .superRefine((value, ctx) => {
    const parts = value.parts.map((item) => item.part);
    if (
      new Set(parts).size !== parts.length ||
      !parts.includes("logo") ||
      (value.kind === "logo" && parts.length !== 1) ||
      (value.kind === "brand" && (!value.description || value.parts.some((item) => !item.description)))
    )
      ctx.addIssue({
        code: "custom",
        message: "A logo is one logo image; a brand needs a logo and a description of each image",
      });
  });
export type AddInspiration = z.infer<typeof addInspirationSchema>;

/** A change to one entry. Only the keys sent change; `position` is the entry's new place
 * (0 is first) among every entry of its section, hidden ones included. */
export const updateInspirationSchema = z
  .strictObject({
    hidden: z.boolean().optional(),
    overrides: inspirationOverridesSchema.optional(),
    position: z.number().int().min(0).max(100_000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");
export type UpdateInspiration = z.infer<typeof updateInspirationSchema>;

/** The most entries one bulk change may name. */
export const INSPIRATION_BULK_LIMIT = 500;
/** The same change for several entries of one list: remove or put back, add tags, or move
 * them together (in their current order) to `position` among the list's other entries. */
export const bulkUpdateInspirationSchema = z
  .strictObject({
    ids: z.array(z.uuid()).min(1).max(INSPIRATION_BULK_LIMIT),
    hidden: z.boolean().optional(),
    addTags: z.array(text(40)).min(1).max(8).optional(),
    position: z.number().int().min(0).max(100_000).optional(),
  })
  .refine(
    (value) => new Set(value.ids).size === value.ids.length && Object.keys(value).length > 1,
    "Name each entry once, with something to change",
  );
export type BulkUpdateInspiration = z.infer<typeof bulkUpdateInspirationSchema>;

export const adminInspirationSchema = z.strictObject({ catalog: inspirationCatalogStateSchema });
export type AdminInspiration = z.infer<typeof adminInspirationSchema>;
