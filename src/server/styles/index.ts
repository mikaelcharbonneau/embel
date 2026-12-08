import "server-only";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  customStyleDetailSchema,
  customStyleSummarySchema,
  stockPhotoSchema,
  type CustomStyle,
  type CustomStyleDetail,
  type CustomStyleSummary,
  type StyleBoardItemView,
} from "@/domain/custom-styles";
import type { AddLibraryItemRequest, AddStockItemRequest, SaveStyleChangesRequest } from "@/domain/custom-style-saving";
import { accountAdminClient } from "../account/admin";
import { getVerifiedAccountContext, type AuthenticatedContext } from "../auth/context";
import { getPrivateAssetPreview } from "../data/asset-previews";
import { ApiError, logServerError, type ApiErrorCode } from "../http/errors";
import { trackUnsplashDownload, verifyStockSelection } from "../stock/unsplash";

/**
 * Saving custom styles (docs/custom-styles.md). Reads go through the person's own login, so row-level security shows
 * only styles of workspaces they belong to. The person's own database functions create, save and delete; the three
 * functions that need the server (adding an Unsplash photo it signed, adding a file it stored, duplicating with file
 * copies) run with the server key for the person whose session was just verified, and check membership again.
 * Stored pictures live in the private fluid-assets bucket at <workspace>/styles/<style>/<item>.webp.
 */

const BUCKET = "fluid-assets";
const MAX_STYLES_LISTED = 500;
const IMAGE_MAX_SIDE = 2_048;

/** The signed-in person, and the workspace a style route acts in once the style is read (the style's own). */
export type StyleContext = { client: SupabaseClient; userId: string };
type Admin = () => SupabaseClient;

export async function getStyleContext(signal?: AbortSignal): Promise<StyleContext> {
  const { client, user } = await getVerifiedAccountContext(signal);
  return { client, userId: user.id };
}

const failures: Record<string, ApiErrorCode> = {
  unauthenticated: "unauthenticated",
  not_found: "not_found",
  invalid_input: "invalid_input",
  style_changed: "style_changed",
  style_full: "style_full",
  style_limit: "style_limit",
};

/** A database refusal as the API's answer. Anything unexpected is "unavailable", never its message. */
function fail(error: { message?: unknown; code?: unknown }): never {
  const message = typeof error.message === "string" ? error.message : "";
  const mapped = failures[message];
  if (mapped) throw new ApiError(mapped);
  if (error.code === "P0002" || error.code === "PGRST116") throw new ApiError("not_found");
  if (error.code === "22023" || error.code === "22P02") throw new ApiError("invalid_input");
  if (error.code === "42501") throw new ApiError("not_found");
  throw new ApiError("integration_unavailable");
}

function parse<T>(schema: z.ZodType<T>, value: unknown, event: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    logServerError(event, parsed.error);
    throw new ApiError("integration_unavailable");
  }
  return parsed.data;
}

const uuid = (value: unknown) => {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new ApiError("not_found");
  return parsed.data.toLowerCase();
};

/** Postgres timestamps as the shared schema expects them (ISO 8601 with an offset). */
const isoTime = z.string().transform((value, ctx) => {
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) {
    ctx.addIssue({ code: "custom", message: "Invalid time" });
    return z.NEVER;
  }
  return time.toISOString();
});

const styleRowSchema = z.object({
  id: z.uuid(),
  owner_id: z.uuid(),
  created_by: z.uuid().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  status: z.string(),
  palette: z.unknown(),
  rules: z.unknown(),
  style_prompt: z.string().nullable(),
  board_note: z.string().nullable(),
  cover_item_id: z.uuid().nullable(),
  revision: z.coerce.number(),
  created_at: isoTime,
  updated_at: isoTime,
});
type StyleRow = z.infer<typeof styleRowSchema>;

const itemRowSchema = z.object({
  id: z.uuid(),
  style_id: z.uuid(),
  origin: z.enum(["unsplash", "library", "upload"]),
  stock_photo: z.unknown(),
  storage_path: z.string().nullable(),
  file_name: z.string().nullable(),
  width: z.number().int(),
  height: z.number().int(),
  x: z.number().int(),
  y: z.number().int(),
  w: z.number().int(),
  z: z.number().int(),
  note: z.string().nullable(),
  added_at: isoTime,
});
type ItemRow = z.infer<typeof itemRowSchema>;

const STYLE_COLUMNS =
  "id,owner_id,created_by,name,description,status,palette,rules,style_prompt,board_note,cover_item_id,revision,created_at,updated_at";
const ITEM_COLUMNS = "id,style_id,origin,stock_photo,storage_path,file_name,width,height,x,y,w,z,note,added_at";

/** The private same-origin address of a stored board picture (membership is checked on every request). */
export const styleImagePath = (styleId: string, itemId: string) => `/api/styles/${styleId}/items/${itemId}/image`;

function toStyle(row: StyleRow): CustomStyle {
  return {
    id: row.id,
    workspaceId: row.owner_id,
    createdBy: row.created_by,
    name: row.name,
    description: row.description,
    status: row.status as CustomStyle["status"],
    palette: row.palette as CustomStyle["palette"],
    rules: row.rules as CustomStyle["rules"],
    stylePrompt: row.style_prompt,
    boardNote: row.board_note,
    coverItemId: row.cover_item_id,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toItem(row: ItemRow): StyleBoardItemView {
  const placement = { x: row.x, y: row.y, w: row.w, z: row.z, note: row.note, addedAt: row.added_at };
  if (row.origin === "unsplash") {
    const photo = parse(stockPhotoSchema, row.stock_photo, "style_stock_item_unreadable");
    return { id: row.id, source: { kind: "stock", photo }, ...placement, previewUrl: photo.imageUrl };
  }
  return {
    id: row.id,
    source: {
      kind: "file",
      origin: row.origin,
      fileId: row.id,
      name: row.file_name ?? "Picture",
      mimeType: "image/webp",
      width: row.width,
      height: row.height,
    },
    ...placement,
    previewUrl: styleImagePath(row.style_id, row.id),
  };
}

async function readStyleRow(ctx: StyleContext, styleId: string): Promise<StyleRow> {
  const { data, error } = await ctx.client.from("styles").select(STYLE_COLUMNS).eq("id", uuid(styleId)).maybeSingle();
  if (error) fail(error);
  if (!data) throw new ApiError("not_found");
  return parse(styleRowSchema, data, "style_unreadable");
}

/** A style with its board, as the Create a custom style screen opens it. */
export async function getStyleDetail(ctx: StyleContext, styleId: string): Promise<CustomStyleDetail> {
  const row = await readStyleRow(ctx, styleId);
  const { data, error } = await ctx.client
    .from("style_board_items")
    .select(ITEM_COLUMNS)
    .eq("style_id", row.id)
    .order("z", { ascending: true })
    .order("added_at", { ascending: true });
  if (error) fail(error);
  const items = parse(z.array(itemRowSchema), data ?? [], "style_items_unreadable");
  return parse(customStyleDetailSchema, { style: toStyle(row), board: items.map(toItem) }, "style_detail_invalid");
}

/** The cards of the Styles page: the workspace's styles, most recently changed first. */
export async function listStyles(auth: AuthenticatedContext): Promise<CustomStyleSummary[]> {
  const { data, error } = await auth.client
    .from("styles")
    .select(STYLE_COLUMNS)
    .eq("owner_id", auth.workspaceId)
    .order("updated_at", { ascending: false })
    .limit(MAX_STYLES_LISTED);
  if (error) fail(error);
  const rows = parse(z.array(styleRowSchema), data ?? [], "styles_unreadable");
  const coverIds = rows.flatMap((row) => (row.cover_item_id ? [row.cover_item_id] : []));
  const covers = new Map<string, string>();
  if (coverIds.length) {
    const result = await auth.client.from("style_board_items").select(ITEM_COLUMNS).in("id", coverIds);
    if (result.error) fail(result.error);
    for (const item of parse(z.array(itemRowSchema), result.data ?? [], "style_items_unreadable")) {
      const view = toItem(item);
      covers.set(item.id, view.source.kind === "stock" ? view.source.photo.thumbUrl : view.previewUrl!);
    }
  }
  return rows.map((row) => {
    const style = toStyle(row);
    return parse(
      customStyleSummarySchema,
      {
        id: style.id,
        name: style.name,
        description: style.description,
        status: style.status,
        palette: style.palette,
        coverUrl: (row.cover_item_id && covers.get(row.cover_item_id)) || null,
        updatedAt: style.updatedAt,
      },
      "style_summary_invalid",
    );
  });
}

/** Starts a draft in the request's workspace. The same id again returns the same style. */
export async function createStyle(auth: AuthenticatedContext, styleId: string): Promise<CustomStyleDetail> {
  const { error } = await auth.client.rpc("create_style", { p_workspace_id: auth.workspaceId, p_style_id: styleId });
  if (error) fail(error);
  return getStyleDetail(auth, styleId);
}

/** Removes stored pictures whose rows are gone. A failure is logged: the daily clean-up removes what is left. */
async function removeFiles(admin: Admin, paths: unknown) {
  const files = z
    .array(z.string().regex(/^[0-9a-f-]{36}\/styles\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/u))
    .safeParse(paths);
  if (!files.success || !files.data.length) return;
  try {
    const { error } = await admin().storage.from(BUCKET).remove(files.data);
    if (error) logServerError("style_files_remove", error);
  } catch (error) {
    logServerError("style_files_remove", error);
  }
}

const removedFilesSchema = z.object({ removedFiles: z.array(z.string()) });

export async function saveStyleChanges(
  ctx: StyleContext,
  styleId: string,
  input: SaveStyleChangesRequest,
  admin: Admin = accountAdminClient,
): Promise<CustomStyleDetail> {
  const changes: Record<string, unknown> = {};
  if (input.style) changes.style = input.style;
  if (input.upsertItems?.length) changes.items = input.upsertItems;
  if (input.removeItemIds?.length) changes.removeItemIds = input.removeItemIds;
  const { data, error } = await ctx.client.rpc("save_style_changes", {
    p_style_id: uuid(styleId),
    p_expected_revision: input.expectedRevision,
    p_changes: changes,
  });
  if (error) fail(error);
  await removeFiles(admin, removedFilesSchema.safeParse(data).data?.removedFiles);
  return getStyleDetail(ctx, styleId);
}

export async function deleteStyle(ctx: StyleContext, styleId: string, admin: Admin = accountAdminClient) {
  const { data, error } = await ctx.client.rpc("delete_style", { p_style_id: uuid(styleId) });
  if (error) fail(error);
  await removeFiles(admin, removedFilesSchema.safeParse(data).data?.removedFiles);
}

const addedSchema = z.object({ revision: z.coerce.number(), added: z.boolean() });

/**
 * Adds an Unsplash photo the server found for this person (its signed token). Unsplash is told about the use once,
 * when the photo is first added (its API guidelines); a retry of the same item changes nothing.
 */
export async function addStockItem(
  ctx: StyleContext,
  styleId: string,
  input: AddStockItemRequest,
  dependencies: { admin?: Admin; track?: typeof trackUnsplashDownload } = {},
): Promise<CustomStyleDetail> {
  const photo = verifyStockSelection(input.token);
  const style = await readStyleRow(ctx, styleId);
  const { data, error } = await (dependencies.admin ?? accountAdminClient)().rpc("add_style_stock_item", {
    p_person: ctx.userId,
    p_style_id: style.id,
    p_item_id: input.id,
    p_photo: photo,
    p_x: input.x,
    p_y: input.y,
    p_w: input.w,
    p_z: input.z,
  });
  if (error) fail(error);
  if (parse(addedSchema, data, "style_stock_item_reply").added)
    await (dependencies.track ?? trackUnsplashDownload)(photo);
  return getStyleDetail(ctx, style.id);
}

/** A picture as the board stores it: decoded, turned upright, at most 2048 px a side, WebP. Anything else is refused. */
export async function prepareStyleImage(bytes: Uint8Array) {
  try {
    const source = sharp(bytes, { limitInputPixels: 60_000_000, animated: false });
    const { format } = await source.metadata();
    if (!format || !["png", "jpeg", "webp"].includes(format)) throw new ApiError("invalid_input");
    const { data, info } = await source
      .rotate()
      .resize({ width: IMAGE_MAX_SIDE, height: IMAGE_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    return { bytes: new Uint8Array(data), width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("invalid_input");
  }
}

const fileName = (name: string) =>
  name
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .trim()
    .slice(0, 200) || "Picture";

/** Stores a picture at the item's path, then adds it to the board. A refused addition removes the file again. */
async function addFileItem(
  ctx: StyleContext,
  style: StyleRow,
  item: { id: string; x: number; y: number; w: number; z: number },
  origin: "library" | "upload",
  name: string,
  bytes: Uint8Array,
  admin: Admin,
): Promise<CustomStyleDetail> {
  const image = await prepareStyleImage(bytes);
  const id = uuid(item.id);
  const path = `${style.owner_id}/styles/${style.id}/${id}.webp`;
  const storage = admin().storage.from(BUCKET);
  // The same item id again (a retry) writes the same picture to the same place.
  const upload = await storage.upload(path, image.bytes, { contentType: "image/webp", upsert: true });
  if (upload.error) {
    logServerError("style_file_upload", upload.error);
    throw new ApiError("integration_unavailable");
  }
  const { data, error } = await admin().rpc("add_style_file_item", {
    p_person: ctx.userId,
    p_style_id: style.id,
    p_item_id: id,
    p_origin: origin,
    p_file_name: fileName(name),
    p_width: image.width,
    p_height: image.height,
    p_x: item.x,
    p_y: item.y,
    p_w: item.w,
    p_z: item.z,
  });
  if (error) {
    // Refused for certain: the file belongs to nothing. Otherwise the outcome is unknown and the file stays (the
    // daily clean-up removes it if no item points at it).
    if (typeof error.message === "string" && error.message in failures) await removeFiles(admin, [path]);
    fail(error);
  }
  parse(addedSchema, data, "style_file_item_reply");
  return getStyleDetail(ctx, style.id);
}

export async function addUploadItem(
  ctx: StyleContext,
  styleId: string,
  item: { id: string; x: number; y: number; w: number; z: number },
  name: string,
  bytes: Uint8Array,
  admin: Admin = accountAdminClient,
): Promise<CustomStyleDetail> {
  const style = await readStyleRow(ctx, styleId);
  return addFileItem(ctx, style, item, "upload", name, bytes, admin);
}

/** Copies a Library picture of the style's workspace onto the board, so deleting it from the Library leaves the
 * style intact. */
export async function addLibraryItem(
  ctx: StyleContext,
  styleId: string,
  input: AddLibraryItemRequest,
  admin: Admin = accountAdminClient,
): Promise<CustomStyleDetail> {
  const style = await readStyleRow(ctx, styleId);
  const picture = await getPrivateAssetPreview(
    { client: ctx.client, userId: ctx.userId, workspaceId: style.owner_id },
    input.assetVersionId,
  );
  return addFileItem(ctx, style, input, "library", "Library picture", picture.bytes, admin);
}

const duplicateSchema = z.object({
  styleId: z.uuid(),
  files: z.array(z.object({ from: z.string(), to: z.string() })).max(30),
});

/** Copies a style and its board as a new draft. When the files cannot be copied the copy is deleted again. */
export async function duplicateStyle(
  ctx: StyleContext,
  styleId: string,
  newStyleId: string,
  admin: Admin = accountAdminClient,
): Promise<CustomStyleDetail> {
  const style = await readStyleRow(ctx, styleId);
  const { data, error } = await admin().rpc("duplicate_style", {
    p_person: ctx.userId,
    p_style_id: style.id,
    p_new_style_id: uuid(newStyleId),
  });
  if (error) fail(error);
  const copy = parse(duplicateSchema, data, "style_duplicate_reply");
  const prefix = `${style.owner_id}/styles/`;
  try {
    const storage = admin().storage.from(BUCKET);
    for (const file of copy.files) {
      if (!file.from.startsWith(prefix) || !file.to.startsWith(prefix)) throw new Error("style_file_outside_prefix");
      const result = await storage.copy(file.from, file.to);
      // A retry finds files it already copied.
      if (result.error && !/exists/iu.test(result.error.message)) throw result.error;
    }
  } catch (cause) {
    logServerError("style_duplicate_files", cause);
    await deleteStyle(ctx, copy.styleId, admin).catch((error) => logServerError("style_duplicate_undo", error));
    throw new ApiError("integration_unavailable");
  }
  return getStyleDetail(ctx, copy.styleId);
}

/** A stored board picture, for a member of the style's workspace only. */
export async function readStyleImage(
  ctx: StyleContext,
  styleId: string,
  itemId: string,
  admin: Admin = accountAdminClient,
): Promise<Uint8Array<ArrayBuffer>> {
  const { data, error } = await ctx.client
    .from("style_board_items")
    .select("storage_path")
    .eq("id", uuid(itemId))
    .eq("style_id", uuid(styleId))
    .maybeSingle();
  if (error) fail(error);
  const path = z.object({ storage_path: z.string() }).safeParse(data);
  if (!path.success) throw new ApiError("not_found");
  const file = await admin().storage.from(BUCKET).download(path.data.storage_path);
  if (file.error || !file.data) {
    logServerError("style_file_download", file.error);
    throw new ApiError("integration_unavailable");
  }
  return new Uint8Array(await file.data.arrayBuffer());
}
