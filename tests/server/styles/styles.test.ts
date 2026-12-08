import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
vi.mock("server-only", () => ({}));
const f = vi.hoisted(() => ({ preview: vi.fn(), verify: vi.fn(), track: vi.fn() }));
vi.mock("@/server/data/asset-previews", () => ({ getPrivateAssetPreview: f.preview }));
vi.mock("@/server/stock/unsplash", () => ({ verifyStockSelection: f.verify, trackUnsplashDownload: f.track }));
import { customStyleDetailSchema } from "@/domain/custom-styles";
import { saveStyleChangesRequestSchema } from "@/domain/custom-style-saving";
import {
  addLibraryItem,
  addStockItem,
  addUploadItem,
  deleteStyle,
  duplicateStyle,
  getStyleDetail,
  readStyleImage,
  saveStyleChanges,
  type StyleContext,
} from "@/server/styles";

const W = randomUUID(),
  S = randomUUID(),
  PERSON = randomUUID(),
  STOCK = randomUUID(),
  FILE = randomUUID();
const now = "2026-12-08 19:00:00.123456+00";
const photo = {
  provider: "unsplash" as const,
  id: "abc123",
  imageUrl: "https://images.unsplash.com/photo-abc123?ixid=x&w=1080",
  thumbUrl: "https://images.unsplash.com/photo-abc123?ixid=x&w=400",
  width: 4000,
  height: 3000,
  colour: "#c0a080",
  alt: "coffee",
  photographerName: "Jane Doe",
  photographerUrl: "https://unsplash.com/@janedoe?utm_source=embel&utm_medium=referral",
  photoUrl: "https://unsplash.com/photos/abc123?utm_source=embel&utm_medium=referral",
  downloadLocation: "https://api.unsplash.com/photos/abc123/download?ixid=x",
};
const styleRow = {
  id: S,
  owner_id: W,
  created_by: PERSON,
  name: "Desert Modern",
  description: null,
  status: "draft",
  palette: [{ hex: "#c0a080", name: "Sand" }],
  rules: [],
  style_prompt: null,
  board_note: null,
  cover_item_id: STOCK,
  revision: 3,
  created_at: now,
  updated_at: now,
};
const item = (id: string, overrides: Record<string, unknown>) => ({
  id,
  style_id: S,
  stock_photo: null,
  storage_path: null,
  file_name: null,
  width: 800,
  height: 600,
  x: 0,
  y: 0,
  w: 240,
  z: 1,
  note: null,
  added_at: now,
  ...overrides,
});
const items = [
  item(STOCK, { origin: "unsplash", stock_photo: photo, width: 4000, height: 3000 }),
  item(FILE, { origin: "upload", storage_path: `${W}/styles/${S}/${FILE}.webp`, file_name: "mood.png", z: 2 }),
];

type Reply = { data: unknown; error: unknown };
/** A stand-in for the Supabase client: table reads answer from `tables`, calls from `rpc`. */
function fakeClient(tables: Record<string, unknown[] | null>, rpc: Record<string, Reply> = {}) {
  const calls: { fn: string; args: unknown }[] = [];
  const client = {
    calls,
    from(table: string) {
      const filters: [string, unknown][] = [];
      const rows = () =>
        (tables[table] ?? []).filter((row) =>
          filters.every(([column, value]) =>
            Array.isArray(value)
              ? value.includes((row as Record<string, unknown>)[column])
              : (row as Record<string, unknown>)[column] === value,
          ),
        );
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => (filters.push([column, value]), builder),
        in: (column: string, value: unknown[]) => (filters.push([column, value]), builder),
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (reply: Reply) => unknown) => resolve({ data: rows(), error: null }),
      };
      return builder;
    },
    async rpc(fn: string, args: unknown) {
      calls.push({ fn, args });
      return rpc[fn] ?? { data: null, error: { message: "unexpected", code: "XX000" } };
    },
    storage: {
      from: () => ({
        upload: vi.fn(async () => ({ data: {}, error: null })),
        remove: vi.fn(async () => ({ data: [], error: null })),
        copy: vi.fn(async () => ({ data: {}, error: null })),
        download: vi.fn(async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null })),
      }),
    },
  };
  return client;
}
type Fake = ReturnType<typeof fakeClient>;
const ctxFor = (client: Fake): StyleContext => ({ client: client as never, userId: PERSON });
/** An admin stand-in whose storage keeps one bucket object, so calls can be inspected. */
function fakeAdmin(rpc: Record<string, Reply>) {
  const admin = fakeClient({}, rpc);
  const bucket = admin.storage.from();
  admin.storage.from = () => bucket;
  return { admin, bucket, get: () => admin as never };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("reading styles", () => {
  it("answers the shared CustomStyleDetail shape, with private addresses for stored files", async () => {
    const detail = await getStyleDetail(ctxFor(fakeClient({ styles: [styleRow], style_board_items: items })), S);
    expect(customStyleDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail.style).toMatchObject({ id: S, workspaceId: W, revision: 3, createdAt: "2026-12-08T19:00:00.123Z" });
    expect(detail.board).toEqual([
      expect.objectContaining({ id: STOCK, source: { kind: "stock", photo }, previewUrl: photo.imageUrl }),
      expect.objectContaining({
        id: FILE,
        source: {
          kind: "file",
          origin: "upload",
          fileId: FILE,
          name: "mood.png",
          mimeType: "image/webp",
          width: 800,
          height: 600,
        },
        previewUrl: `/api/styles/${S}/items/${FILE}/image`,
      }),
    ]);
  });

  it("answers not found for a style the person cannot see, and for a bad id", async () => {
    const ctx = ctxFor(fakeClient({ styles: [] }));
    await expect(getStyleDetail(ctx, S)).rejects.toMatchObject({ code: "not_found" });
    await expect(getStyleDetail(ctx, "nope")).rejects.toMatchObject({ code: "not_found" });
    await expect(readStyleImage(ctx, S, FILE)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("saving", () => {
  it("sends one change to the database, deletes removed files, and maps a stale revision", async () => {
    const client = fakeClient(
      { styles: [styleRow], style_board_items: items },
      { save_style_changes: { data: { revision: 4, removedFiles: [`${W}/styles/${S}/${FILE}.webp`] }, error: null } },
    );
    const { bucket, get } = fakeAdmin({});
    const input = saveStyleChangesRequestSchema.parse({
      expectedRevision: 3,
      style: { name: " Desert Modern " },
      upsertItems: [{ id: STOCK, x: 5, note: "" }],
      removeItemIds: [FILE],
    });
    await saveStyleChanges(ctxFor(client), S, input, get);
    expect(client.calls).toEqual([
      {
        fn: "save_style_changes",
        args: {
          p_style_id: S,
          p_expected_revision: 3,
          p_changes: {
            style: { name: "Desert Modern" },
            items: [{ id: STOCK, x: 5, note: "" }],
            removeItemIds: [FILE],
          },
        },
      },
    ]);
    expect(bucket.remove).toHaveBeenCalledWith([`${W}/styles/${S}/${FILE}.webp`]);

    const stale = fakeClient(
      { styles: [styleRow] },
      { save_style_changes: { data: null, error: { message: "style_changed", code: "PT409" } } },
    );
    await expect(saveStyleChanges(ctxFor(stale), S, { expectedRevision: 2 }, get)).rejects.toMatchObject({
      code: "style_changed",
      status: 409,
    });
  });

  it("refuses requests outside the agreed shapes", () => {
    for (const bad of [
      {},
      { expectedRevision: 0 },
      { expectedRevision: 1, style: { name: "" } },
      { expectedRevision: 1, style: { revision: 2 } },
      { expectedRevision: 1, upsertItems: [{ id: STOCK, w: 10 }] },
      { expectedRevision: 1, upsertItems: [{ id: STOCK, source: {} }] },
      { expectedRevision: 1, removeItemIds: ["nope"] },
    ])
      expect(saveStyleChangesRequestSchema.safeParse(bad).success).toBe(false);
  });

  it("only removes files at a style path", async () => {
    const client = fakeClient(
      { styles: [styleRow] },
      { delete_style: { data: { removedFiles: ["elsewhere/x.png"] }, error: null } },
    );
    const { bucket, get } = fakeAdmin({});
    await deleteStyle(ctxFor(client), S, get);
    expect(bucket.remove).not.toHaveBeenCalled();
  });
});

describe("adding images", () => {
  const place = { x: 10, y: 20, w: 240, z: 3 };

  it("adds a signed Unsplash photo for the verified person and tells Unsplash once", async () => {
    f.verify.mockReturnValue(photo);
    const ctx = ctxFor(fakeClient({ styles: [styleRow], style_board_items: items }));
    const { admin, get } = fakeAdmin({ add_style_stock_item: { data: { revision: 4, added: true }, error: null } });
    const track = vi.fn(async () => undefined);
    const id = randomUUID();
    await addStockItem(ctx, S, { id, ...place, token: "signed" }, { admin: get, track });
    expect(f.verify).toHaveBeenCalledWith("signed");
    expect(admin.calls[0]).toEqual({
      fn: "add_style_stock_item",
      args: { p_person: PERSON, p_style_id: S, p_item_id: id, p_photo: photo, p_x: 10, p_y: 20, p_w: 240, p_z: 3 },
    });
    expect(track).toHaveBeenCalledWith(photo);

    // A retry of the same item: no second report.
    const retry = fakeAdmin({ add_style_stock_item: { data: { revision: 4, added: false }, error: null } });
    track.mockClear();
    await addStockItem(ctx, S, { id, ...place, token: "signed" }, { admin: retry.get, track });
    expect(track).not.toHaveBeenCalled();
  });

  it("refuses a photo without a valid token before touching the board", async () => {
    f.verify.mockImplementation(() => {
      throw Object.assign(new Error("invalid_input"), { code: "invalid_input" });
    });
    const { admin, get } = fakeAdmin({});
    await expect(
      addStockItem(
        ctxFor(fakeClient({ styles: [styleRow] })),
        S,
        { id: randomUUID(), ...place, token: "x" },
        { admin: get },
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(admin.calls).toEqual([]);
  });

  it("stores an upload as WebP at the item's own path, then adds it; a full board removes the file again", async () => {
    const png = new Uint8Array(
      await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "#c0a080" } })
        .png()
        .toBuffer(),
    );
    const ctx = ctxFor(fakeClient({ styles: [styleRow], style_board_items: items }));
    const id = randomUUID();
    const ok = fakeAdmin({ add_style_file_item: { data: { revision: 4, added: true }, error: null } });
    await addUploadItem(ctx, S, { id, ...place }, "mood\u0000board.png", png, ok.get);
    const [path, bytes, options] = ok.bucket.upload.mock.calls[0] as unknown as [string, Uint8Array, object];
    expect(path).toBe(`${W}/styles/${S}/${id}.webp`);
    expect(options).toMatchObject({ contentType: "image/webp" });
    expect((await sharp(bytes).metadata()).format).toBe("webp");
    expect(ok.admin.calls[0]!.args).toMatchObject({
      p_person: PERSON,
      p_origin: "upload",
      p_file_name: "mood board.png",
      p_width: 2048,
      p_height: 683,
    });

    const full = fakeAdmin({ add_style_file_item: { data: null, error: { message: "style_full", code: "PT409" } } });
    await expect(addUploadItem(ctx, S, { id, ...place }, "x.png", png, full.get)).rejects.toMatchObject({
      code: "style_full",
    });
    expect(full.bucket.remove).toHaveBeenCalledWith([`${W}/styles/${S}/${id}.webp`]);

    const unknown = fakeAdmin({ add_style_file_item: { data: null, error: { message: "timeout", code: "57014" } } });
    await expect(addUploadItem(ctx, S, { id, ...place }, "x.png", png, unknown.get)).rejects.toMatchObject({
      code: "integration_unavailable",
    });
    expect(unknown.bucket.remove).not.toHaveBeenCalled();
  });

  it("refuses files that are not PNG, JPEG or WebP pictures, and styles the person cannot see", async () => {
    const ctx = ctxFor(fakeClient({ styles: [styleRow] }));
    const { bucket, get } = fakeAdmin({});
    for (const bytes of [new TextEncoder().encode("<svg/>"), new Uint8Array([0, 1, 2])])
      await expect(addUploadItem(ctx, S, { id: randomUUID(), ...place }, "x", bytes, get)).rejects.toMatchObject({
        code: "invalid_input",
      });
    await expect(
      addUploadItem(ctxFor(fakeClient({ styles: [] })), S, { id: randomUUID(), ...place }, "x", new Uint8Array(), get),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it("copies a Library picture of the style's own workspace", async () => {
    const jpeg = new Uint8Array(
      await sharp({ create: { width: 40, height: 30, channels: 3, background: "#000" } })
        .jpeg()
        .toBuffer(),
    );
    f.preview.mockResolvedValue({ bytes: jpeg, mimeType: "image/jpeg" });
    const client = fakeClient({ styles: [styleRow], style_board_items: items });
    const version = randomUUID();
    const { admin, get } = fakeAdmin({ add_style_file_item: { data: { revision: 4, added: true }, error: null } });
    await addLibraryItem(ctxFor(client), S, { id: randomUUID(), ...place, assetVersionId: version }, get);
    expect(f.preview).toHaveBeenCalledWith(expect.objectContaining({ userId: PERSON, workspaceId: W }), version);
    expect(admin.calls[0]!.args).toMatchObject({ p_origin: "library", p_width: 40, p_height: 30 });
  });
});

describe("duplicating", () => {
  it("copies the files the database lists, and deletes the copy when copying fails", async () => {
    const copyId = randomUUID();
    const files = [{ from: `${W}/styles/${S}/${FILE}.webp`, to: `${W}/styles/${copyId}/${randomUUID()}.webp` }];
    const client = fakeClient(
      { styles: [styleRow, { ...styleRow, id: copyId }], style_board_items: [] },
      { delete_style: { data: { removedFiles: [] }, error: null } },
    );
    const ok = fakeAdmin({ duplicate_style: { data: { styleId: copyId, files }, error: null } });
    const detail = await duplicateStyle(ctxFor(client), S, copyId, ok.get);
    expect(detail.style.id).toBe(copyId);
    expect(ok.bucket.copy).toHaveBeenCalledWith(files[0]!.from, files[0]!.to);

    const broken = fakeAdmin({ duplicate_style: { data: { styleId: copyId, files }, error: null } });
    broken.bucket.copy.mockResolvedValue({ data: null, error: { message: "Storage down" } } as never);
    await expect(duplicateStyle(ctxFor(client), S, copyId, broken.get)).rejects.toMatchObject({
      code: "integration_unavailable",
    });
    expect(client.calls).toContainEqual({ fn: "delete_style", args: { p_style_id: copyId } });
  });
});
