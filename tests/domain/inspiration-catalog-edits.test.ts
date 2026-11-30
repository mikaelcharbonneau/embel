import { describe, expect, it } from "vitest";
import {
  inspirationBrands,
  inspirationCatalog,
  inspirationGallery,
  inspirationLogoLibrary,
  inspirationOverviewSchema,
  INSPIRATION_CATALOG_VERSION,
  resolveInspirationCatalog,
  uploadedInspirationSchema,
  type InspirationCatalogState,
} from "@/domain/inspiration";

const HASH = "b".repeat(64);
const upload = (id: string, kind: "identity" | "logo", brand: string) =>
  uploadedInspirationSchema.parse({
    id,
    slug: `${brand.toLowerCase()}-${id.slice(0, 8)}`,
    brand,
    kind,
    description: `${brand} logo`,
    image: `/inspiration/uploads/${HASH}.webp`,
    width: 800,
    height: 400,
    contentHash: HASH,
    elements: ["logo"],
    tags: [],
    availableSince: "admin.2026-11-30",
    parts: [
      {
        part: "logo",
        image: `/inspiration/uploads/${HASH}.webp`,
        thumbnail: `/inspiration/uploads/${HASH}-small.webp`,
        width: 800,
        height: 400,
        contentHash: HASH,
        description: `${brand} logo`,
      },
    ],
  });
const edit = (referenceId: string, value: Partial<InspirationCatalogState["edits"][number]>) => ({
  referenceId,
  hidden: false,
  rank: null,
  overrides: {},
  ...value,
});
const ids = (list: readonly { id: string }[]) => list.map((item) => item.id);

describe("the Inspiration catalog with an admin's changes", () => {
  it("is the shipped catalog when nothing was changed", () => {
    const catalog = resolveInspirationCatalog();
    expect(catalog.brands).toEqual(inspirationBrands);
    expect(catalog.gallery).toEqual(inspirationGallery);
    expect(catalog.brands[0]).toBe(inspirationBrands[0]);
    expect(catalog.entries).toHaveLength(inspirationGallery.length);
    expect(catalog.entries.every((entry) => !entry.hidden && !entry.uploaded && entry.design === entry.base)).toBe(
      true,
    );
    expect(resolveInspirationCatalog({ edits: [], added: [] }).gallery).toEqual(inspirationGallery);
    // Retired single-image designs are still found for older saved likes, but not shown.
    const retired = inspirationCatalog[0]!;
    expect(catalog.find(retired.id)).toBe(retired);
    expect(catalog.shows(retired.id)).toBe(false);
    expect(catalog.find("cccccccc-cccc-4ccc-8ccc-cccccccccccc")).toBeUndefined();
  });

  it("drops hidden entries from the gallery but keeps them for the admin list", () => {
    const [first, second] = inspirationBrands,
      logo = inspirationLogoLibrary[0]!;
    const catalog = resolveInspirationCatalog({
      edits: [edit(first!.id, { hidden: true }), edit(logo.id, { hidden: true })],
      added: [],
    });
    expect(catalog.brands[0]).toBe(second);
    expect(catalog.gallery).toHaveLength(inspirationGallery.length - 2);
    expect(catalog.shows(first!.id)).toBe(false);
    expect(catalog.entries).toHaveLength(inspirationGallery.length);
    expect(catalog.entries[0]).toMatchObject({ hidden: true, section: "brands" });
    expect(catalog.find(first!.id)).toBe(first);
  });

  it("orders each section by position, leaving unmoved entries in their shipped order", () => {
    const brands = inspirationBrands,
      logos = inspirationLogoLibrary;
    const catalog = resolveInspirationCatalog({
      edits: [edit(brands[3]!.id, { rank: -1 }), edit(brands[0]!.id, { rank: 1.5 }), edit(logos[2]!.id, { rank: -1 })],
      added: [],
    });
    expect(ids(catalog.brands).slice(0, 4)).toEqual(ids([brands[3]!, brands[1]!, brands[0]!, brands[2]!]));
    expect(ids(catalog.gallery).slice(brands.length, brands.length + 3)).toEqual(
      ids([logos[2]!, logos[0]!, logos[1]!]),
    );
  });

  it("applies text changes to what is shown and keeps the catalog descriptor beside it", () => {
    const brand = inspirationBrands[0]!,
      logo = inspirationLogoLibrary[0]!;
    const catalog = resolveInspirationCatalog({
      edits: [
        edit(brand.id, { overrides: { description: "New look.", tags: ["new"], parts: { colors: "New colors." } } }),
        edit(logo.id, { overrides: { brand: "NFL Plus" } }),
      ],
      added: [],
    });
    const shown = catalog.brands[0]!;
    expect(shown).toMatchObject({ id: brand.id, brand: brand.brand, description: "New look.", tags: ["new"] });
    expect(shown.parts.find((part) => part.part === "colors")!.description).toBe("New colors.");
    expect(shown.parts.find((part) => part.part === "logo")).toEqual(brand.parts.find((part) => part.part === "logo"));
    expect(catalog.base(brand.id)).toBe(brand);
    // A library logo's texts follow its name.
    expect(catalog.find(logo.id)).toMatchObject({ brand: "NFL Plus", description: "NFL Plus logo" });
    expect(catalog.entries.find((entry) => entry.design.id === logo.id)!.design.parts[0]!.description).toBe(
      "NFL Plus logo",
    );
  });

  it("places uploads in their section, first unless positioned, and ignores one that reuses a shipped id", () => {
    const board = upload("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "identity", "Board"),
      logo = upload("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "logo", "Mark"),
      clash = { ...upload(inspirationBrands[0]!.id, "identity", "Clash") };
    const catalog = resolveInspirationCatalog({
      edits: [edit(logo.id, { rank: 0.5 })],
      added: [board, logo, clash],
    });
    expect(catalog.brands[0]!.id).toBe(board.id);
    expect(catalog.brands[1]).toBe(inspirationBrands[0]);
    expect(catalog.brands).toHaveLength(inspirationBrands.length + 1);
    expect(ids(catalog.gallery).slice(catalog.brands.length, catalog.brands.length + 3)).toEqual([
      inspirationLogoLibrary[0]!.id,
      logo.id,
      inspirationLogoLibrary[1]!.id,
    ]);
    expect(catalog.entries.filter((entry) => entry.uploaded).map((entry) => entry.design.id)).toEqual([
      board.id,
      logo.id,
    ]);
  });

  it("accepts a like on an uploaded entry only with the catalog state that describes it", () => {
    const logo = upload("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "logo", "Mark");
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const overview = (elements: string[]) => ({
      ownerId,
      projectId,
      projectTitle: "Fixture",
      projectScope: "complete_brand",
      projectRevision: 1,
      catalogVersion: INSPIRATION_CATALOG_VERSION,
      selectionRevision: 1,
      choices: [
        {
          referenceId: logo.id,
          ownerId,
          projectId,
          revision: 1,
          ensemble: false,
          elements,
          updatedAt: "2026-11-30T10:00:00Z",
        },
      ],
    });
    const catalog = { edits: [], added: [logo] };
    expect(inspirationOverviewSchema.safeParse(overview(["logo"])).success).toBe(false);
    expect(inspirationOverviewSchema.safeParse({ ...overview(["logo"]), catalog }).success).toBe(true);
    expect(inspirationOverviewSchema.safeParse({ ...overview(["colors"]), catalog }).success).toBe(false);
  });
});
