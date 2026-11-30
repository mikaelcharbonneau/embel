import { z } from "zod";
import {
  referenceElementSchema,
  referenceReactionSchema,
  setReferenceReactionSchema,
  type ReferenceElement,
} from "./identity-references";
import { projectScopeSchema } from "./projects";
import catalogData from "./inspiration-catalog.json" with { type: "json" };
import brandData from "./inspiration-brands.json" with { type: "json" };
import logoData from "./inspiration-logos.json" with { type: "json" };

export const INSPIRATION_CATALOG_VERSION = "2026-10-13.1";
/** Most catalog references (and saved choices) one overview may list. */
export const INSPIRATION_REFERENCE_LIMIT = 3000;
/** The five images every brand has, in display order. */
export type InspirationPart = "logo" | "colors" | "typefaces" | "socials" | "visuals";
export type InspirationPartImage = {
  part: InspirationPart;
  image: string;
  thumbnail: string;
  width: number;
  height: number;
  contentHash: string;
  description: string;
  /** The image's flat edge color, when it has one (see scripts/build-inspiration-brands.mjs). */
  fill?: string;
};
export type InspirationDesign = {
  id: string;
  slug: string;
  brand: string;
  creator?: string;
  kind: "identity" | "logo";
  description: string;
  sourceUrl?: string;
  image: string;
  width: number;
  height: number;
  contentHash: string;
  elements: ReferenceElement[];
  tags: string[];
  availableSince?: string;
  provenance?: { source: string; license: string; trademarkNotice: string };
  parts?: InspirationPartImage[];
};
export type InspirationBrand = InspirationDesign & { parts: InspirationPartImage[] };
/** Brands shown in the gallery: one saved choice per brand, where liking the
 * whole brand is the choice's ensemble flag and liking a part is its element. */
export const inspirationBrands: readonly InspirationBrand[] = brandData as InspirationBrand[];
/** A logo library entry as stored in inspiration-logos.json (written by
 * scripts/build-inspiration-logos.mjs, which writes the same descriptor to the
 * database catalog). */
type LibraryLogoEntry = {
  id: string;
  slug: string;
  brand: string;
  width: number;
  height: number;
  contentHash: string;
  fill?: string;
};
export const LOGO_LIBRARY_SINCE = "2026-11-24.1";
function expandInspirationLogo(logo: LibraryLogoEntry): InspirationBrand {
  const image = `/inspiration/logos/${logo.slug}.webp`,
    description = `${logo.brand} logo`;
  return {
    id: logo.id,
    slug: logo.slug,
    brand: logo.brand,
    kind: "logo",
    description,
    image,
    width: logo.width,
    height: logo.height,
    contentHash: logo.contentHash,
    elements: ["logo"],
    tags: [],
    availableSince: LOGO_LIBRARY_SINCE,
    parts: [
      {
        part: "logo",
        image,
        thumbnail: `/inspiration/logos/${logo.slug}-small.webp`,
        width: logo.width,
        height: logo.height,
        contentHash: logo.contentHash,
        ...(logo.fill ? { fill: logo.fill } : {}),
        description,
      },
    ],
  };
}
/** The logo library: single real-world logos shown only in the Logos tab, after
 * the brand boards' logos. Each can be liked as a logo; it is shown for
 * inspiration only and does not guide generation (no style notes). */
export const inspirationLogoLibrary: readonly InspirationBrand[] = (logoData as LibraryLogoEntry[]).map(
  expandInspirationLogo,
);
/** Everything the gallery shows: the brand boards, then the logo library. */
export const inspirationGallery: readonly InspirationBrand[] = [...inspirationBrands, ...inspirationLogoLibrary];
/** Every catalog reference a saved choice may name. The earlier single-image
 * designs are no longer shown; they stay so older saved records still read. */
export const inspirationCatalog: readonly InspirationDesign[] = [
  ...(catalogData as InspirationDesign[]),
  ...inspirationGallery,
];
export const inspirationParts: readonly InspirationPart[] = ["logo", "colors", "typefaces", "socials", "visuals"];
export const inspirationPartElements: Record<InspirationPart, ReferenceElement> = {
  logo: "logo",
  colors: "colors",
  typefaces: "typography",
  socials: "composition",
  visuals: "images",
};
export const inspirationPartLabels: Record<InspirationPart, string> = {
  logo: "Logo",
  colors: "Colors",
  typefaces: "Typefaces",
  socials: "Socials",
  visuals: "Visuals",
};
/** Gallery categories: whole brands, or one part across every brand. */
export type InspirationCategory = "brands" | InspirationPart;
export const inspirationCategories: readonly { value: InspirationCategory; label: string }[] = [
  { value: "brands", label: "Brands" },
  { value: "logo", label: "Logos" },
  { value: "colors", label: "Colors" },
  { value: "typefaces", label: "Typefaces" },
  { value: "socials", label: "Socials" },
  { value: "visuals", label: "Visuals" },
];
export const isInspirationBrand = (design?: InspirationDesign): design is InspirationBrand =>
  Boolean(design?.parts?.length);
/** A logo library entry: one logo image, liked only as a logo. */
export const isLibraryLogo = (design?: InspirationDesign): design is InspirationBrand =>
  isInspirationBrand(design) && design.kind === "logo";
export const inspirationLabels: Record<ReferenceElement, string> = {
  logo: "Logo",
  typography: "Typography",
  colors: "Colors",
  graphics: "Graphics",
  images: "Photography",
  composition: "Layout",
};
const INSPIRATION_PART_VALUES = ["logo", "colors", "typefaces", "socials", "visuals"] as const;
const catalogText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value), "Unsupported control character");
const catalogTags = z.array(catalogText(40)).max(8);
/** Where the app serves an uploaded Inspiration image from (named by its content hash). */
export const INSPIRATION_UPLOAD_PATH = /^\/inspiration\/uploads\/[a-f0-9]{64}(?:-small)?\.webp$/u;
/** Uploaded Inspiration entries one catalog may hold (also enforced by the database). */
export const INSPIRATION_UPLOAD_LIMIT = 500;
export const INSPIRATION_TEXT_LIMITS = { brand: 80, description: 400, part: 300 } as const;
/** The text an admin changed on a catalog entry. The catalog row itself never changes. */
export const inspirationOverridesSchema = z.strictObject({
  brand: catalogText(INSPIRATION_TEXT_LIMITS.brand).optional(),
  description: catalogText(INSPIRATION_TEXT_LIMITS.description).optional(),
  tags: catalogTags.optional(),
  parts: z.partialRecord(z.enum(INSPIRATION_PART_VALUES), catalogText(INSPIRATION_TEXT_LIMITS.part)).optional(),
});
export type InspirationOverrides = z.infer<typeof inspirationOverridesSchema>;
const inspirationEditSchema = z.strictObject({
  referenceId: z.uuid(),
  hidden: z.boolean(),
  rank: z.number().nullable(),
  overrides: inspirationOverridesSchema,
});
const uploadedImagePath = z.string().regex(INSPIRATION_UPLOAD_PATH);
const imageSize = z.number().int().min(1).max(8192);
const contentHash = z.string().regex(/^[a-f0-9]{64}$/u);
export const uploadedInspirationImageSchema = z.strictObject({
  image: uploadedImagePath,
  thumbnail: uploadedImagePath,
  width: imageSize,
  height: imageSize,
  contentHash,
  fill: z
    .string()
    .regex(/^#[a-f0-9]{6}$/u)
    .optional(),
});
export type UploadedInspirationImage = z.infer<typeof uploadedInspirationImageSchema>;
/** An entry an admin added: the same descriptor shape as a shipped brand or library logo. */
export const uploadedInspirationSchema = z.strictObject({
  id: z.uuid(),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
    .max(120),
  brand: catalogText(INSPIRATION_TEXT_LIMITS.brand),
  kind: z.enum(["identity", "logo"]),
  description: catalogText(INSPIRATION_TEXT_LIMITS.description),
  image: uploadedImagePath,
  width: imageSize,
  height: imageSize,
  contentHash,
  elements: z.array(referenceElementSchema).min(1).max(6),
  tags: catalogTags,
  availableSince: z.string().min(1).max(40),
  parts: z
    .array(
      uploadedInspirationImageSchema.extend({
        part: z.enum(INSPIRATION_PART_VALUES),
        description: catalogText(INSPIRATION_TEXT_LIMITS.part),
      }),
    )
    .min(1)
    .max(5),
});
/** Admin changes to the catalog, read with every overview: edited entries and uploaded ones. */
export const inspirationCatalogStateSchema = z.strictObject({
  edits: z.array(inspirationEditSchema).max(INSPIRATION_REFERENCE_LIMIT),
  added: z.array(uploadedInspirationSchema).max(INSPIRATION_UPLOAD_LIMIT),
});
export type InspirationCatalogState = z.infer<typeof inspirationCatalogStateSchema>;
export type InspirationSection = "brands" | "logos";
/** One gallery entry as the admin area lists it, shown or hidden. */
export type InspirationEntry = {
  /** The entry as shown: its descriptor with the admin's text changes applied. */
  design: InspirationBrand;
  /** The entry's unchanged catalog descriptor. */
  base: InspirationBrand;
  section: InspirationSection;
  hidden: boolean;
  uploaded: boolean;
  overrides: InspirationOverrides;
  rank: number;
};
export type ResolvedInspirationCatalog = {
  /** Brand boards shown in the gallery, in order. */
  brands: readonly InspirationBrand[];
  /** Brand boards, then the logo library: everything the gallery shows. */
  gallery: readonly InspirationBrand[];
  /** Every entry by section and order, including hidden ones. */
  entries: readonly InspirationEntry[];
  /** Whether the gallery shows this reference. */
  shows: (id: string) => boolean;
  /** Any reference a saved choice may name, as shown (hidden and retired ones included). */
  find: (id: string) => InspirationDesign | undefined;
  /** The same reference's unchanged catalog descriptor. */
  base: (id: string) => InspirationDesign | undefined;
};
function applyOverrides(base: InspirationBrand, overrides: InspirationOverrides): InspirationBrand {
  if (!Object.keys(overrides).length) return base;
  const brand = overrides.brand ?? base.brand;
  // A library logo's texts are its name followed by "logo"; they follow a new name.
  const derived = base.kind === "logo" && overrides.brand ? `${brand} logo` : undefined;
  return {
    ...base,
    brand,
    description: overrides.description ?? derived ?? base.description,
    tags: overrides.tags ?? base.tags,
    parts: base.parts.map((part) => ({
      ...part,
      description: overrides.parts?.[part.part] ?? derived ?? part.description,
    })),
  };
}
const shippedCatalog: InspirationCatalogState = { edits: [], added: [] };
const resolvedCatalogs = new WeakMap<InspirationCatalogState, ResolvedInspirationCatalog>();
let lastResolved: { content: string; catalog: ResolvedInspirationCatalog } | undefined;
/** The catalog with an admin's changes applied. Without changes it is the shipped catalog. */
export function resolveInspirationCatalog(state: InspirationCatalogState = shippedCatalog): ResolvedInspirationCatalog {
  const cached = resolvedCatalogs.get(state);
  if (cached) return cached;
  // Each read of an overview parses a new state object; equal content keeps one result,
  // so the gallery's lists stay the same objects between reads.
  const content = JSON.stringify(state);
  if (lastResolved?.content === content) {
    resolvedCatalogs.set(state, lastResolved.catalog);
    return lastResolved.catalog;
  }
  const edits = new Map(state.edits.map((edit) => [edit.referenceId, edit]));
  const shipped = new Set(inspirationCatalog.map((design) => design.id));
  const added = (state.added as InspirationBrand[]).filter((design) => !shipped.has(design.id));
  const uploaded = new Set(added.map((design) => design.id));
  const section = (list: readonly InspirationBrand[], kind: InspirationSection): InspirationEntry[] => {
    const uploads = added.filter((design) => (design.kind === "logo") === (kind === "logos"));
    return [...uploads, ...list]
      .map((base, index) => {
        const edit = edits.get(base.id),
          overrides = edit?.overrides ?? {};
        return {
          design: applyOverrides(base, overrides),
          base,
          section: kind,
          hidden: edit?.hidden ?? false,
          uploaded: uploaded.has(base.id),
          overrides,
          // Shipped entries keep their shipped order; an upload without a place goes first.
          rank: edit?.rank ?? (uploaded.has(base.id) ? -1 : index - uploads.length),
        };
      })
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => a.entry.rank - b.entry.rank || a.index - b.index)
      .map(({ entry }) => entry);
  };
  const entries = [...section(inspirationBrands, "brands"), ...section(inspirationLogoLibrary, "logos")];
  const shown = entries.filter((entry) => !entry.hidden);
  const byId = new Map(entries.map((entry) => [entry.design.id, entry]));
  const visible = new Set(shown.map((entry) => entry.design.id));
  const retired = new Map((catalogData as InspirationDesign[]).map((design) => [design.id, design]));
  const resolved: ResolvedInspirationCatalog = {
    brands: shown.filter((entry) => entry.section === "brands").map((entry) => entry.design),
    gallery: shown.map((entry) => entry.design),
    entries,
    shows: (id) => visible.has(id),
    find: (id) => byId.get(id)?.design ?? retired.get(id),
    base: (id) => byId.get(id)?.base ?? retired.get(id),
  };
  resolvedCatalogs.set(state, resolved);
  lastResolved = { content, catalog: resolved };
  return resolved;
}
export const inspirationMutationSchema = setReferenceReactionSchema.extend({
  catalogVersion: z.literal(INSPIRATION_CATALOG_VERSION),
  expectedProjectRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export type InspirationMutation = z.infer<typeof inspirationMutationSchema>;
export const inspirationOverviewSchema = z
  .strictObject({
    ownerId: z.uuid(),
    projectId: z.uuid(),
    projectTitle: z.string().min(1).max(160),
    projectScope: projectScopeSchema,
    projectRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    catalogVersion: z.literal(INSPIRATION_CATALOG_VERSION),
    availableReferenceIds: z.array(z.uuid()).max(INSPIRATION_REFERENCE_LIMIT).optional(),
    /** Added by the server beside the database's answer; absent means the shipped catalog. */
    catalog: inspirationCatalogStateSchema.optional(),
    selectionRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    choices: z.array(referenceReactionSchema).max(INSPIRATION_REFERENCE_LIMIT),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>(),
      catalog = resolveInspirationCatalog(value.catalog);
    for (const choice of value.choices) {
      const design = catalog.base(choice.referenceId);
      if (
        seen.has(choice.referenceId) ||
        !design ||
        choice.ownerId !== value.ownerId ||
        choice.projectId !== value.projectId ||
        choice.revision > value.selectionRevision ||
        choice.elements.some((element) => !design.elements.includes(element))
      )
        ctx.addIssue({ code: "custom", message: "Unbound inspiration choice" });
      seen.add(choice.referenceId);
    }
  });
export type InspirationOverview = z.infer<typeof inspirationOverviewSchema>;
type InspirationChoice = z.infer<typeof referenceReactionSchema>;
export type InspirationPreferences = Pick<InspirationChoice, "ensemble" | "elements">;
export const hasInspirationChoice = (choice?: InspirationPreferences) =>
  Boolean(choice && (choice.ensemble || choice.elements.length));
export function sameInspirationChoice(left: InspirationPreferences, right: InspirationPreferences) {
  return (
    left.ensemble === right.ensemble &&
    left.elements.length === right.elements.length &&
    left.elements.every((element) => right.elements.includes(element))
  );
}
/** How many likes a choice holds: the whole brand counts once, and so does each part. */
export const inspirationLikeCount = (choice?: InspirationPreferences) =>
  choice ? Number(choice.ensemble) + choice.elements.length : 0;
export const partLiked = (choice: InspirationPreferences | undefined, part: InspirationPart) =>
  Boolean(choice?.elements.includes(inspirationPartElements[part]));
export const toggleWhole = (choice: InspirationPreferences): InspirationPreferences => ({
  ensemble: !choice.ensemble,
  elements: choice.elements,
});
export function togglePart(choice: InspirationPreferences, part: InspirationPart): InspirationPreferences {
  const element = inspirationPartElements[part];
  return {
    ensemble: choice.ensemble,
    elements: choice.elements.includes(element)
      ? choice.elements.filter((value) => value !== element)
      : [...choice.elements, element],
  };
}
const searchable = (...values: string[]) => values.join(" ").normalize("NFKC").toLocaleLowerCase("en");
const queryTerms = (query: string) =>
  query.trim().normalize("NFKC").toLocaleLowerCase("en").split(/\s+/u).filter(Boolean);
/** Brands matching a search across their name, description, tags and images. */
export function filterInspirationBrands(brands: readonly InspirationBrand[], query: string) {
  const terms = queryTerms(query);
  return brands.filter((brand) => {
    const text = searchable(
      brand.brand,
      brand.description,
      ...brand.tags,
      ...brand.parts.map((part) => part.description),
    );
    return terms.every((term) => text.includes(term));
  });
}
/** One part across brands, matching a search on the brand's name, tags and that image. */
export function filterInspirationParts(brands: readonly InspirationBrand[], part: InspirationPart, query: string) {
  const terms = queryTerms(query);
  return brands.flatMap((brand) => {
    const image = brand.parts.find((item) => item.part === part);
    if (!image) return [];
    const text = searchable(brand.brand, ...brand.tags, image.description);
    return terms.every((term) => text.includes(term)) ? [{ brand, image }] : [];
  });
}
