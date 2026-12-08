import { z } from "zod";
import {
  STYLE_BOARD_MAX_IMAGES,
  STYLE_DESCRIPTION_MAX_LENGTH,
  STYLE_NAME_MAX_LENGTH,
  STYLE_NOTE_MAX_LENGTH,
  STYLE_PROMPT_MAX_LENGTH,
  customStyleSchema,
  styleBoardItemSchema,
} from "./custom-styles";
import { STOCK_TOKEN_MAX_LENGTH } from "./stock-images";

/**
 * Request bodies of the routes that save custom styles (docs/custom-styles.md). The shapes they answer with are in
 * custom-styles.ts (CustomStyleDetail, CustomStyleSummary). Ids of new styles and board items are made in the browser
 * (crypto.randomUUID), so a retried request never makes a second one.
 */

export const STYLE_UPLOAD_MAX_BYTES = 10_485_760;
export const STYLE_UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

/** Where a new image lands on the board. */
const placement = styleBoardItemSchema.pick({ x: true, y: true, w: true, z: true });

export const createStyleRequestSchema = z.strictObject({ id: z.uuid() });
export type CreateStyleRequest = z.infer<typeof createStyleRequestSchema>;

/** Empty text clears a field, as null does. */
const clearable = (max: number) => z.string().trim().max(max).nullable();

/**
 * One autosave: the fields that changed, moves and notes of images already on the board, and images removed, saved
 * together or not at all. `expectedRevision` is the style's revision the screen last saw; a save made from an older
 * copy is refused (409 style_changed). The answer is the saved style (CustomStyleDetail) with its new revision.
 */
export const saveStyleChangesRequestSchema = z.strictObject({
  expectedRevision: z.number().int().positive().nullable(),
  style: z
    .strictObject({
      name: z.string().trim().min(1).max(STYLE_NAME_MAX_LENGTH),
      description: clearable(STYLE_DESCRIPTION_MAX_LENGTH),
      status: customStyleSchema.shape.status,
      palette: customStyleSchema.shape.palette,
      rules: customStyleSchema.shape.rules,
      stylePrompt: clearable(STYLE_PROMPT_MAX_LENGTH),
      boardNote: clearable(STYLE_NOTE_MAX_LENGTH),
      coverItemId: z.uuid().nullable(),
    })
    .partial()
    .optional(),
  upsertItems: z
    .array(
      z.strictObject({
        id: z.uuid(),
        ...placement.partial().shape,
        note: clearable(STYLE_NOTE_MAX_LENGTH).optional(),
      }),
    )
    .max(STYLE_BOARD_MAX_IMAGES)
    .optional(),
  removeItemIds: z.array(z.uuid()).max(STYLE_BOARD_MAX_IMAGES).optional(),
});
export type SaveStyleChangesRequest = z.infer<typeof saveStyleChangesRequestSchema>;

/** Adds an Unsplash photo from the Stock tab: `token` is the search result's (StockSearchPhoto.token). */
export const addStockItemRequestSchema = z.strictObject({
  id: z.uuid(),
  ...placement.shape,
  token: z.string().min(1).max(STOCK_TOKEN_MAX_LENGTH),
});
export type AddStockItemRequest = z.infer<typeof addStockItemRequestSchema>;

/** Copies a Library picture (an asset version of the style's workspace) onto the board. */
export const addLibraryItemRequestSchema = z.strictObject({
  id: z.uuid(),
  ...placement.shape,
  assetVersionId: z.uuid(),
});
export type AddLibraryItemRequest = z.infer<typeof addLibraryItemRequestSchema>;

/**
 * An upload is sent as the raw image (PNG, JPEG or WebP, at most 10 MB) with its id and placement in the query
 * string (`?id=&x=&y=&w=&z=`) and its file name, URI-encoded, in the `X-Embel-File-Name` header.
 */
export const addUploadItemParamsSchema = z.strictObject({
  id: z.uuid(),
  x: z.coerce.number().pipe(placement.shape.x),
  y: z.coerce.number().pipe(placement.shape.y),
  w: z.coerce.number().pipe(placement.shape.w),
  z: z.coerce.number().pipe(placement.shape.z),
});
export const STYLE_UPLOAD_NAME_HEADER = "x-embel-file-name";

export const duplicateStyleRequestSchema = z.strictObject({ id: z.uuid() });
