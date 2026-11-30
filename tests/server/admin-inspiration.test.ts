import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn(), objects: new Map<string, Uint8Array>() }));
vi.mock("@/server/auth/context", () => ({ getAuthenticatedContext: mocks.auth }));
vi.mock("@/server/account/admin", () => ({
  accountAdminClient: () => ({
    storage: {
      from: (bucket: string) => ({
        upload: async (name: string, bytes: Uint8Array) => {
          mocks.objects.set(`${bucket}/${name}`, new Uint8Array(bytes));
          return { data: { path: name }, error: null };
        },
        exists: async (name: string) => ({ data: mocks.objects.has(`${bucket}/${name}`), error: null }),
        download: async (name: string) => {
          const bytes = mocks.objects.get(`${bucket}/${name}`);
          return bytes
            ? { data: new Blob([bytes as Uint8Array<ArrayBuffer>]), error: null }
            : { data: null, error: { status: 404 } };
        },
      }),
    },
  }),
}));
import { GET as access } from "@/app/api/admin/access/route";
import { GET, PATCH as bulkPatch, POST } from "@/app/api/admin/inspiration/route";
import { POST as upload } from "@/app/api/admin/inspiration/images/route";
import { PATCH } from "@/app/api/admin/inspiration/[referenceId]/route";
import { GET as media } from "@/app/inspiration/uploads/[file]/route";
import {
  inspirationBrands,
  inspirationLogoLibrary,
  uploadedInspirationImageSchema,
  uploadedInspirationSchema,
  type InspirationCatalogState,
} from "@/domain/inspiration";

const origin = "https://fluid.example.invalid";
const empty: InspirationCatalogState = { edits: [], added: [] };
let admin = true,
  state = empty;
const calls = (name: string) => mocks.rpc.mock.calls.filter(([called]) => called === name);
const send = (path: string, method: string, body: BodyInit | null, type = "application/json", from = origin) =>
  new Request(`${origin}${path}`, { method, headers: { origin: from, "content-type": type }, body });
const json = (path: string, method: string, body: unknown) => send(path, method, JSON.stringify(body));
const png = (width = 2000, height = 1000) =>
  sharp({ create: { width, height, channels: 3, background: "#123456" } })
    .png()
    .toBuffer();
const uploadImage = async (section = "logos") =>
  uploadedInspirationImageSchema.parse(
    await (
      await upload(
        send(
          `/api/admin/inspiration/images?section=${section}`,
          "POST",
          (await png()) as Uint8Array<ArrayBuffer>,
          "image/png",
        ),
      )
    ).json(),
  );
const patch = (id: string, body: unknown) =>
  PATCH(json(`/api/admin/inspiration/${id}`, "PATCH", body), { params: Promise.resolve({ referenceId: id }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("APP_ORIGIN", origin);
  mocks.objects.clear();
  admin = true;
  state = empty;
  mocks.auth.mockResolvedValue({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", client: { rpc: mocks.rpc } });
  mocks.rpc.mockImplementation(async (name: string) => {
    if (name === "get_admin_access") return { data: admin, error: null };
    return { data: state, error: null };
  });
});

describe("admin access", () => {
  it("tells the account menu whether this account is an admin, and treats a missing check as no", async () => {
    expect(await (await access()).json()).toEqual({ admin: true });
    admin = false;
    expect(await (await access()).json()).toEqual({ admin: false });
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    expect(await (await access()).json()).toEqual({ admin: false });
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "57014" } });
    expect((await access()).status).toBe(503);
  });

  it("answers not found on every admin route for other accounts, before reading or storing anything", async () => {
    admin = false;
    const id = inspirationBrands[0]!.id;
    expect((await GET()).status).toBe(404);
    expect((await POST(json("/api/admin/inspiration", "POST", {}))).status).toBe(404);
    expect((await patch(id, { hidden: true })).status).toBe(404);
    const body = new Request(`${origin}/api/admin/inspiration/images`, {
      method: "POST",
      headers: { origin, "content-type": "image/png" },
      body: (await png()) as Uint8Array<ArrayBuffer>,
    });
    expect((await upload(body)).status).toBe(404);
    expect(body.bodyUsed).toBe(false);
    expect(mocks.objects.size).toBe(0);
    expect(mocks.rpc.mock.calls.every(([name]) => name === "get_admin_access")).toBe(true);
  });

  it("refuses cross-origin changes", async () => {
    const id = inspirationBrands[0]!.id;
    const foreign = "https://foreign.example.invalid";
    expect((await POST(send("/api/admin/inspiration", "POST", "{}", "application/json", foreign))).status).toBe(403);
    expect(
      (
        await PATCH(send(`/api/admin/inspiration/${id}`, "PATCH", "{}", "application/json", foreign), {
          params: Promise.resolve({ referenceId: id }),
        })
      ).status,
    ).toBe(403);
    expect((await upload(send("/api/admin/inspiration/images", "POST", "x", "image/png", foreign))).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("admin Inspiration images", () => {
  it("stores an upload as two WebP sizes named by content, and serves them to the gallery", async () => {
    const image = await uploadImage();
    expect(image).toMatchObject({ width: 1200, height: 600, fill: "#123456" });
    expect(image.image).toBe(`/inspiration/uploads/${image.contentHash}.webp`);
    expect([...mocks.objects.keys()].sort()).toEqual([
      `embel-inspiration/${image.contentHash}-small.webp`,
      `embel-inspiration/${image.contentHash}.webp`,
    ]);
    const small = await sharp(mocks.objects.get(`embel-inspiration/${image.contentHash}-small.webp`)).metadata();
    expect(small).toMatchObject({ format: "webp", width: 480 });
    // Brand images keep the brand boards' larger size.
    expect(await uploadImage("brands")).toMatchObject({ width: 1600, height: 800 });

    const served = await media(new Request(`${origin}${image.thumbnail}`), {
      params: Promise.resolve({ file: `${image.contentHash}-small.webp` }),
    });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/webp");
    expect(served.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(
      mocks.objects.get(`embel-inspiration/${image.contentHash}-small.webp`),
    );
    for (const file of [`${"0".repeat(64)}.webp`, "../secret.webp", `${image.contentHash}.png`])
      expect((await media(new Request(origin), { params: Promise.resolve({ file }) })).status).toBe(404);
  });

  it("refuses files that are not PNG, JPEG or WebP pictures, and oversized bodies", async () => {
    const path = "/api/admin/inspiration/images";
    expect((await upload(send(path, "POST", "not an image", "image/png"))).status).toBe(422);
    expect(
      (await upload(send(path, "POST", "<svg xmlns='http://www.w3.org/2000/svg'/>", "image/svg+xml"))).status,
    ).toBe(422);
    expect((await upload(send(path, "POST", new Uint8Array(4_000_001), "image/png"))).status).toBe(413);
    expect(mocks.objects.size).toBe(0);
  });
});

describe("admin Inspiration entries", () => {
  it("adds a logo first in the library from an uploaded image, and refuses images it did not store", async () => {
    const image = await uploadImage();
    const body = { kind: "logo", brand: "Señor Fixture", tags: ["Bold"], parts: [{ part: "logo", image }] };
    const response = await POST(json("/api/admin/inspiration", "POST", body));
    expect(response.status).toBe(201);
    const [[, args]] = calls("admin_add_inspiration_reference") as [
      [string, { p_descriptor: unknown; p_rank: number }],
    ];
    const descriptor = uploadedInspirationSchema.parse(args.p_descriptor);
    expect(descriptor).toMatchObject({
      brand: "Señor Fixture",
      kind: "logo",
      description: "Señor Fixture logo",
      elements: ["logo"],
      tags: ["bold"],
      image: image.image,
      contentHash: image.contentHash,
    });
    expect(descriptor.slug).toBe(`senor-fixture-${descriptor.id.slice(0, 8)}`);
    expect(descriptor.parts).toEqual([{ part: "logo", ...image, description: "Señor Fixture logo" }]);
    expect(args.p_rank).toBe(-1);

    const missing = { ...image, image: `/inspiration/uploads/${"0".repeat(64)}.webp`, contentHash: "0".repeat(64) };
    expect(
      (await POST(json("/api/admin/inspiration", "POST", { ...body, parts: [{ part: "logo", image: missing }] })))
        .status,
    ).toBe(422);
    // A brand needs a description of the brand and of each image.
    expect((await POST(json("/api/admin/inspiration", "POST", { ...body, kind: "brand" }))).status).toBe(422);
    expect(calls("admin_add_inspiration_reference")).toHaveLength(1);
  });

  it("adds a brand with its images in gallery order and the elements they stand for", async () => {
    const image = await uploadImage("brands");
    const response = await POST(
      json("/api/admin/inspiration", "POST", {
        kind: "brand",
        brand: "Fixture Brand",
        description: "A calm fixture identity.",
        tags: [],
        parts: [
          { part: "colors", description: "Two blues.", image },
          { part: "logo", description: "A blue square.", image },
        ],
      }),
    );
    expect(response.status).toBe(201);
    const [[, args]] = calls("admin_add_inspiration_reference") as [[string, { p_descriptor: unknown }]];
    expect(uploadedInspirationSchema.parse(args.p_descriptor)).toMatchObject({
      kind: "identity",
      elements: ["logo", "colors"],
      parts: [{ part: "logo" }, { part: "colors" }],
    });
  });

  it("turns a new position into a rank between its neighbours, within the entry's own section", async () => {
    const [first, second, third] = inspirationBrands;
    await patch(third!.id, { position: 1 });
    expect(calls("admin_set_inspiration_edit").at(-1)).toEqual([
      "admin_set_inspiration_edit",
      { p_reference_id: third!.id, p_edit: { rank: 0.5 } },
    ]);
    await patch(third!.id, { position: 0 });
    expect(calls("admin_set_inspiration_edit").at(-1)![1]).toMatchObject({ p_edit: { rank: -1 } });
    await patch(first!.id, { position: 99_999 });
    expect(calls("admin_set_inspiration_edit").at(-1)![1]).toMatchObject({
      p_edit: { rank: inspirationBrands.length },
    });
    // A moved neighbour is taken into account.
    state = { edits: [{ referenceId: second!.id, hidden: true, rank: 40.25, overrides: {} }], added: [] };
    await patch(first!.id, { position: 40 });
    expect(calls("admin_set_inspiration_edit").at(-1)![1]).toMatchObject({ p_edit: { rank: 40.625 } });
    const logo = inspirationLogoLibrary[5]!;
    await patch(logo.id, { position: 0 });
    expect(calls("admin_set_inspiration_edit").at(-1)![1]).toMatchObject({ p_edit: { rank: -1 } });
  });

  it("keeps only text that differs from the catalog, and refuses unknown entries and empty changes", async () => {
    const brand = inspirationBrands[0]!;
    await patch(brand.id, {
      hidden: false,
      overrides: {
        brand: brand.brand,
        description: "A new description.",
        tags: brand.tags,
        parts: { logo: brand.parts[0]!.description, colors: "New colors text." },
      },
    });
    expect(calls("admin_set_inspiration_edit").at(-1)![1]).toEqual({
      p_reference_id: brand.id,
      p_edit: {
        hidden: false,
        overrides: { description: "A new description.", parts: { colors: "New colors text." } },
      },
    });
    expect((await patch("cccccccc-cccc-4ccc-8ccc-cccccccccccc", { hidden: true })).status).toBe(404);
    expect((await patch("not-an-id", { hidden: true })).status).toBe(404);
    expect((await patch(brand.id, {})).status).toBe(422);
    expect((await patch(brand.id, { overrides: { brand: "" } })).status).toBe(422);
    expect((await patch(brand.id, { rank: 3 })).status).toBe(422);
    mocks.rpc.mockImplementation(async (name: string) =>
      name === "admin_set_inspiration_edit"
        ? { data: null, error: { code: "42501" } }
        : { data: name === "get_admin_access" ? true : state, error: null },
    );
    expect((await patch(brand.id, { hidden: true })).status).toBe(404);
  });

  it("applies one change to several entries: remove, add tags, or move them together in order", async () => {
    const [first, second, third, fourth] = inspirationBrands;
    const bulk = (body: unknown) => bulkPatch(json("/api/admin/inspiration", "PATCH", body));
    const edits = () =>
      Object.fromEntries(
        calls("admin_set_inspiration_edit").map(([, args]) => {
          const { p_reference_id, p_edit } = args as { p_reference_id: string; p_edit: unknown };
          return [p_reference_id, p_edit];
        }),
      );
    expect((await bulk({ ids: [third!.id, first!.id], hidden: true })).status).toBe(200);
    expect(edits()).toEqual({ [first!.id]: { hidden: true }, [third!.id]: { hidden: true } });

    mocks.rpc.mockClear();
    // Named in any order, they keep their gallery order and land between the neighbours.
    await bulk({ ids: [third!.id, first!.id], position: 1 });
    const moved = edits() as Record<string, { rank: number }>;
    expect(Object.keys(moved).sort()).toEqual([first!.id, third!.id].sort());
    expect(moved[first!.id]!.rank).toBeCloseTo(1 + 2 / 3, 10);
    expect(moved[third!.id]!.rank).toBeCloseTo(2 + 1 / 3, 10);
    mocks.rpc.mockClear();
    await bulk({ ids: [first!.id, second!.id], position: 0 });
    expect(edits()).toEqual({ [first!.id]: { rank: 0 }, [second!.id]: { rank: 1 } });
    mocks.rpc.mockClear();
    await bulk({ ids: [first!.id, second!.id], position: 100_000 });
    expect(edits()).toEqual({
      [first!.id]: { rank: inspirationBrands.length },
      [second!.id]: { rank: inspirationBrands.length + 1 },
    });

    mocks.rpc.mockClear();
    state = {
      edits: [{ referenceId: fourth!.id, hidden: false, rank: null, overrides: { brand: "Kept" } }],
      added: [],
    };
    await bulk({ ids: [fourth!.id], addTags: ["New", fourth!.tags[0]] });
    expect(edits()).toEqual({ [fourth!.id]: { overrides: { brand: "Kept", tags: [...fourth!.tags, "new"] } } });

    mocks.rpc.mockClear();
    for (const invalid of [
      { ids: [first!.id] },
      { ids: [], hidden: true },
      { ids: [first!.id, first!.id], hidden: true },
      { ids: [first!.id, inspirationLogoLibrary[0]!.id], position: 0 },
      { ids: [first!.id], addTags: ["a", "b", "c", "d", "e", "f", "g", "h"] },
    ])
      expect((await bulk(invalid)).status).toBe(422);
    expect((await bulk({ ids: ["cccccccc-cccc-4ccc-8ccc-cccccccccccc"], hidden: true })).status).toBe(404);
    expect(calls("admin_set_inspiration_edit")).toHaveLength(0);
    admin = false;
    expect((await bulk({ ids: [first!.id], hidden: true })).status).toBe(404);
    expect(
      (await bulkPatch(send("/api/admin/inspiration", "PATCH", "{}", "application/json", "https://x.invalid"))).status,
    ).toBe(403);
  });

  it("stops a bulk change at the first failure and reports it", async () => {
    const ids = inspirationBrands.slice(0, 20).map((brand) => brand.id);
    let applied = 0;
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "get_admin_access") return { data: true, error: null };
      if (name !== "admin_set_inspiration_edit") return { data: state, error: null };
      return ++applied === 3 ? { data: null, error: { code: "57014" } } : { data: state, error: null };
    });
    expect((await bulkPatch(json("/api/admin/inspiration", "PATCH", { ids, hidden: true }))).status).toBe(503);
    expect(applied).toBeLessThan(ids.length);
  });

  it("lists the catalog state for the admin screen", async () => {
    state = { edits: [{ referenceId: inspirationBrands[0]!.id, hidden: true, rank: null, overrides: {} }], added: [] };
    const response = await GET();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ catalog: state });
  });
});
