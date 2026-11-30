import "server-only";
import { createHash, randomUUID } from "node:crypto";
import sharp, { type Sharp } from "sharp";
import {
  INSPIRATION_UPLOAD_PATH,
  inspirationCatalogStateSchema,
  inspirationPartElements,
  resolveInspirationCatalog,
  uploadedInspirationSchema,
  type InspirationCatalogState,
  type InspirationEntry,
  type InspirationOverrides,
  type InspirationSection,
  type UploadedInspirationImage,
} from "@/domain/inspiration";
import {
  addInspirationSchema,
  bulkUpdateInspirationSchema,
  updateInspirationSchema,
  type AdminInspiration,
  type UpdateInspiration,
} from "@/domain/inspiration-admin";
import { referenceElements } from "@/domain/identity-references";
import { accountAdminClient } from "@/server/account/admin";
import type { AuthenticatedContext } from "@/server/auth/context";
import { ApiError } from "@/server/http/errors";
import { requireAdmin } from "./access";

/** Uploaded Inspiration images. Private: only this module (with the server's secret key) reads or writes it. */
const BUCKET = "embel-inspiration";
// The same sizes and quality the shipped images were built with (scripts/build-inspiration-*.mjs).
const SIZES = {
  brands: { large: 1600, small: 800, quality: [82, 80] },
  logos: { large: 1200, small: 480, quality: [78, 76] },
} as const;

function fail(error: { code?: string }): never {
  if (error.code === "42501" || error.code === "P0002") throw new ApiError("not_found");
  if (error.code === "23505") throw new ApiError("conflict");
  if (error.code && ["22023", "23514", "22P02"].includes(error.code)) throw new ApiError("invalid_input");
  throw new ApiError("integration_unavailable");
}
function catalogState(data: unknown): InspirationCatalogState {
  const parsed = inspirationCatalogStateSchema.safeParse(data);
  if (!parsed.success) throw new ApiError("integration_unavailable");
  return parsed.data;
}
async function readState(auth: AuthenticatedContext) {
  const result = await auth.client.rpc("get_inspiration_catalog_edits");
  if (result.error) fail(result.error);
  return catalogState(result.data);
}

export async function getAdminInspiration(auth: AuthenticatedContext): Promise<AdminInspiration> {
  await requireAdmin(auth);
  return { catalog: await readState(auth) };
}

// The color around an image's edges, when its edges are one flat color: the gallery then
// shows a very wide or tall image whole on that color instead of cropping it.
async function edgeFill(input: Sharp) {
  const size = 48,
    { data, info } = await input
      .clone()
      .resize(size, size, { fit: "fill" })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  const pixels: number[][] = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (x > 1 && y > 1 && x < size - 2 && y < size - 2) continue;
      const at = (y * size + x) * info.channels;
      pixels.push([data[at]!, data[at + 1]!, data[at + 2]!]);
    }
  const mean = [0, 1, 2].map((channel) => pixels.reduce((sum, pixel) => sum + pixel[channel]!, 0) / pixels.length);
  const spread = Math.sqrt(
    pixels.reduce(
      (sum, pixel) => sum + pixel.reduce((total, value, channel) => total + (value - mean[channel]!) ** 2, 0),
      0,
    ) /
      pixels.length /
      3,
  );
  return spread <= 10 ? `#${mean.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}` : undefined;
}

/** Turn one uploaded picture into the gallery's two WebP sizes. Rejects anything that is not a PNG, JPEG or WebP image. */
export async function prepareInspirationImage(bytes: Uint8Array, section: InspirationSection) {
  const sizes = SIZES[section];
  try {
    const source = sharp(bytes, { limitInputPixels: 60_000_000, animated: false });
    const { format } = await source.metadata();
    if (!format || !["png", "jpeg", "webp"].includes(format)) throw new ApiError("invalid_input");
    const input = source.rotate();
    const large = await input
      .clone()
      .resize({ width: sizes.large, withoutEnlargement: true })
      .webp({ quality: sizes.quality[0] })
      .toBuffer({ resolveWithObject: true });
    const small = await input
      .clone()
      .resize({ width: sizes.small, withoutEnlargement: true })
      .webp({ quality: sizes.quality[1] })
      .toBuffer();
    const contentHash = createHash("sha256").update(large.data).digest("hex");
    const fill = await edgeFill(input);
    const image: UploadedInspirationImage = {
      image: `/inspiration/uploads/${contentHash}.webp`,
      thumbnail: `/inspiration/uploads/${contentHash}-small.webp`,
      width: large.info.width,
      height: large.info.height,
      contentHash,
      ...(fill ? { fill } : {}),
    };
    return { image, large: large.data, small };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("invalid_input");
  }
}

const objectName = (path: string) => path.slice("/inspiration/uploads/".length);

export async function uploadInspirationImage(
  auth: AuthenticatedContext,
  bytes: Uint8Array,
  section: InspirationSection,
): Promise<UploadedInspirationImage> {
  await requireAdmin(auth);
  const prepared = await prepareInspirationImage(bytes, section);
  const storage = accountAdminClient().storage.from(BUCKET);
  // Named by content, so sending the same picture again replaces it with identical bytes.
  for (const [path, data] of [
    [prepared.image.image, prepared.large],
    [prepared.image.thumbnail, prepared.small],
  ] as const) {
    const { error } = await storage.upload(objectName(path), data, {
      contentType: "image/webp",
      cacheControl: "31536000",
      upsert: true,
    });
    if (error) throw new ApiError("integration_unavailable");
  }
  return prepared.image;
}

/** One uploaded image's bytes, for the public route that serves it. Null when there is no such image. */
export async function readInspirationUpload(file: string): Promise<Uint8Array | null> {
  if (!INSPIRATION_UPLOAD_PATH.test(`/inspiration/uploads/${file}`)) return null;
  const { data, error } = await accountAdminClient().storage.from(BUCKET).download(file);
  if (error || !data) {
    // Storage answers 404 (400 on older versions) for a name it does not hold.
    const failure = error as { status?: number; originalError?: { status?: number } } | null;
    const status = failure?.status ?? failure?.originalError?.status;
    if (status === 400 || status === 404) return null;
    throw new ApiError("integration_unavailable");
  }
  return new Uint8Array(await data.arrayBuffer());
}

const slugify = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 80);
const sectionEntries = (state: InspirationCatalogState, section: InspirationSection) =>
  resolveInspirationCatalog(state).entries.filter((entry) => entry.section === section);

export async function addInspirationReference(auth: AuthenticatedContext, value: unknown): Promise<AdminInspiration> {
  await requireAdmin(auth);
  const parsed = addInspirationSchema.safeParse(value);
  if (!parsed.success) throw new ApiError("invalid_input");
  const input = parsed.data,
    section: InspirationSection = input.kind === "logo" ? "logos" : "brands";
  // Every image must be one this server stored: a descriptor never points at a missing file.
  const storage = accountAdminClient().storage.from(BUCKET);
  for (const { image } of input.parts)
    for (const path of [image.image, image.thumbnail]) {
      if (objectName(path).replace("-small", "") !== `${image.contentHash}.webp`) throw new ApiError("invalid_input");
      const { data, error } = await storage.exists(objectName(path));
      if (error) throw new ApiError("integration_unavailable");
      if (!data) throw new ApiError("invalid_input");
    }
  const id = randomUUID(),
    description = input.description ?? `${input.brand} logo`;
  const order = ["logo", "colors", "typefaces", "socials", "visuals"];
  const parts = [...input.parts]
    .sort((a, b) => order.indexOf(a.part) - order.indexOf(b.part))
    .map((item) => ({ part: item.part, ...item.image, description: item.description ?? description }));
  const elements = new Set(parts.map((item) => inspirationPartElements[item.part]));
  const logo = parts[0]!;
  const descriptor = uploadedInspirationSchema.safeParse({
    id,
    slug: [slugify(input.brand) || "upload", id.slice(0, 8)].join("-"),
    brand: input.brand,
    kind: input.kind === "logo" ? "logo" : "identity",
    description,
    image: logo.image,
    width: logo.width,
    height: logo.height,
    contentHash: logo.contentHash,
    elements: referenceElements.filter((element) => elements.has(element)),
    tags: input.tags.map((tag) => tag.toLowerCase()),
    availableSince: `admin.${new Date().toISOString().slice(0, 10)}`,
    parts,
  });
  if (!descriptor.success) throw new ApiError("invalid_input");
  // New entries go first in their section; the admin can move them afterwards.
  const first = sectionEntries(await readState(auth), section)[0];
  const result = await auth.client.rpc("admin_add_inspiration_reference", {
    p_descriptor: descriptor.data,
    p_rank: (first?.rank ?? 0) - 1,
  });
  if (result.error) fail(result.error);
  return { catalog: catalogState(result.data) };
}

/** Ranks that sort `count` entries, in order, at `position` among the others of their section. */
function ranksAt(others: InspirationEntry[], position: number, count: number): number[] {
  const at = Math.min(position, others.length),
    before = others[at - 1]?.rank,
    after = others[at]?.rank;
  const ranks = Array.from({ length: count }, (_, index) =>
    before === undefined
      ? (after ?? 0) - (count - index)
      : after === undefined
        ? before + index + 1
        : before + ((after - before) * (index + 1)) / (count + 1),
  );
  // Neighbours too close to fit distinct numbers between them: the entries cannot be placed here.
  const sequence = [...(before === undefined ? [] : [before]), ...ranks, ...(after === undefined ? [] : [after])];
  if (sequence.some((rank, index) => index > 0 && !(rank > sequence[index - 1]!))) throw new ApiError("conflict");
  return ranks;
}
/** Keep only what differs from the catalog descriptor, so undoing a change removes it. */
function changedOverrides(entry: InspirationEntry, overrides: InspirationOverrides): InspirationOverrides {
  const { base } = entry,
    sameTags = (tags: string[]) =>
      tags.length === base.tags.length && tags.every((tag, index) => tag === base.tags[index]);
  const parts = Object.fromEntries(
    Object.entries(overrides.parts ?? {}).filter(([part, text]) => {
      const image = base.parts.find((item) => item.part === part);
      return image && text !== image.description;
    }),
  );
  return {
    ...(overrides.brand && overrides.brand !== base.brand ? { brand: overrides.brand } : {}),
    ...(overrides.description && overrides.description !== base.description
      ? { description: overrides.description }
      : {}),
    ...(overrides.tags && !sameTags(overrides.tags) ? { tags: overrides.tags } : {}),
    ...(Object.keys(parts).length ? { parts } : {}),
  };
}

export async function updateInspirationReference(
  auth: AuthenticatedContext,
  referenceId: string,
  value: unknown,
): Promise<AdminInspiration> {
  await requireAdmin(auth);
  const parsed = updateInspirationSchema.safeParse(value);
  if (!parsed.success) throw new ApiError("invalid_input");
  const input: UpdateInspiration = parsed.data,
    state = await readState(auth);
  const entry = resolveInspirationCatalog(state).entries.find((item) => item.design.id === referenceId);
  if (!entry) throw new ApiError("not_found");
  const edit = {
    ...(input.hidden !== undefined ? { hidden: input.hidden } : {}),
    ...(input.overrides
      ? {
          overrides: changedOverrides(entry, {
            ...input.overrides,
            tags: input.overrides.tags?.map((tag) => tag.toLowerCase()),
          }),
        }
      : {}),
    ...(input.position !== undefined
      ? {
          rank: ranksAt(
            sectionEntries(state, entry.section).filter((item) => item.design.id !== referenceId),
            input.position,
            1,
          )[0],
        }
      : {}),
  };
  const result = await auth.client.rpc("admin_set_inspiration_edit", { p_reference_id: referenceId, p_edit: edit });
  if (result.error) fail(result.error);
  return { catalog: catalogState(result.data) };
}

/** The same change for several entries. Each entry is one database call; they are not one
 * transaction, so after a failure the caller reads the catalog again to see what was applied. */
export async function updateInspirationReferences(
  auth: AuthenticatedContext,
  value: unknown,
): Promise<AdminInspiration> {
  await requireAdmin(auth);
  const parsed = bulkUpdateInspirationSchema.safeParse(value);
  if (!parsed.success) throw new ApiError("invalid_input");
  const input = parsed.data,
    state = await readState(auth),
    byId = new Map(resolveInspirationCatalog(state).entries.map((entry) => [entry.design.id, entry]));
  const named = new Set(input.ids);
  if (input.ids.some((id) => !byId.has(id))) throw new ApiError("not_found");
  // Moved together, the entries keep the order they have now.
  const entries = [...byId.values()].filter((entry) => named.has(entry.design.id));
  let ranks: number[] | undefined;
  if (input.position !== undefined) {
    const section = entries[0]!.section;
    if (entries.some((entry) => entry.section !== section)) throw new ApiError("invalid_input");
    ranks = ranksAt(
      sectionEntries(state, section).filter((entry) => !named.has(entry.design.id)),
      input.position,
      entries.length,
    );
  }
  const addTags = input.addTags?.map((tag) => tag.toLowerCase());
  const edits = entries.map((entry, index) => {
    const tags = addTags ? [...new Set([...entry.design.tags, ...addTags])] : undefined;
    if (tags && tags.length > 8) throw new ApiError("invalid_input");
    return {
      id: entry.design.id,
      edit: {
        ...(input.hidden !== undefined ? { hidden: input.hidden } : {}),
        ...(tags ? { overrides: changedOverrides(entry, { ...entry.overrides, tags }) } : {}),
        ...(ranks ? { rank: ranks[index] } : {}),
      },
    };
  });
  let failed: { code?: string } | undefined,
    next = 0;
  const work = async () => {
    while (next < edits.length && !failed) {
      const { id, edit } = edits[next++]!;
      const result = await auth.client.rpc("admin_set_inspiration_edit", { p_reference_id: id, p_edit: edit });
      if (result.error) failed = result.error;
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, edits.length) }, work));
  if (failed) fail(failed);
  return { catalog: await readState(auth) };
}
