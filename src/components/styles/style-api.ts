import { z } from "zod";
import {
  AccountRequestError,
  accountRequest,
  safeAccountErrorCode,
  workspaceHeaders,
} from "@/components/workspace/account-api";
import {
  STYLE_UPLOAD_NAME_HEADER,
  type AddLibraryItemRequest,
  type AddStockItemRequest,
  type SaveStyleChangesRequest,
} from "@/domain/custom-style-saving";
import { customStyleDetailSchema, customStyleSummarySchema, type CustomStyleDetail } from "@/domain/custom-styles";

/**
 * The browser's side of the custom style routes (docs/custom-styles.md). Every call names the tab's workspace; the
 * routes for one style act in that style's own workspace. Failures are AccountRequestError with the HTTP status.
 */

const listSchema = z.strictObject({ styles: z.array(customStyleSummarySchema) });
const deletedSchema = z.strictObject({ deleted: z.literal(true) });

export const listStyles = (signal: AbortSignal) => accountRequest("/api/styles", listSchema, { signal });

export const createStyle = (id: string, signal: AbortSignal) =>
  accountRequest("/api/styles", customStyleDetailSchema, { signal, method: "POST", body: { id } });

export const getStyle = (id: string, signal: AbortSignal) =>
  accountRequest(`/api/styles/${id}`, customStyleDetailSchema, { signal });

export const saveStyleChanges = (id: string, body: SaveStyleChangesRequest, signal: AbortSignal) =>
  accountRequest(`/api/styles/${id}`, customStyleDetailSchema, { signal, method: "PATCH", body });

export const deleteStyle = (id: string, signal: AbortSignal) =>
  accountRequest(`/api/styles/${id}`, deletedSchema, { signal, method: "DELETE" });

export const duplicateStyle = (id: string, copyId: string, signal: AbortSignal) =>
  accountRequest(`/api/styles/${id}/duplicate`, customStyleDetailSchema, {
    signal,
    method: "POST",
    body: { id: copyId },
  });

export const addStockItem = (id: string, body: AddStockItemRequest, signal: AbortSignal) =>
  accountRequest(`/api/styles/${id}/items/stock`, customStyleDetailSchema, { signal, method: "POST", body });

export const addLibraryItem = (id: string, body: AddLibraryItemRequest, signal: AbortSignal) =>
  accountRequest(`/api/styles/${id}/items/library`, customStyleDetailSchema, { signal, method: "POST", body });

/** Sends the picture itself as the body; the route stores a WebP copy. */
export async function addUploadItem(
  id: string,
  item: { id: string; x: number; y: number; w: number; z: number },
  file: File,
  signal: AbortSignal,
): Promise<CustomStyleDetail> {
  const params = new URLSearchParams({
    id: item.id,
    x: String(item.x),
    y: String(item.y),
    w: String(item.w),
    z: String(item.z),
  });
  const response = await fetch(`/api/styles/${id}/items/upload?${params}`, {
    method: "POST",
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    signal,
    headers: {
      Accept: "application/json",
      "Content-Type": file.type,
      [STYLE_UPLOAD_NAME_HEADER]: encodeURIComponent(file.name.slice(0, 200) || "Picture"),
      ...workspaceHeaders(),
    },
    body: file,
  });
  if (!response.ok) throw new AccountRequestError(response.status, await safeAccountErrorCode(response));
  const parsed = customStyleDetailSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new AccountRequestError(502);
  return parsed.data;
}
