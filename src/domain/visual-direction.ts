import { z } from "zod";
import {
  INSPIRATION_CATALOG_VERSION,
  inspirationOverviewSchema,
  hasInspirationChoice,
  resolveInspirationCatalog,
  type InspirationDesign,
  type InspirationOverview,
} from "./inspiration";
import { referenceElementSchema } from "./identity-references";

export const VISUAL_DIRECTION_MAX_BYTES = 32768;
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const note = z
  .string()
  .trim()
  .max(1200)
  .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value), "Unsupported control character");
const visualDirectionGuidanceSchema = z.strictObject({
  character: note,
  colors: note,
  typography: note,
  graphics: note,
});
type VisualDirectionGuidance = z.infer<typeof visualDirectionGuidanceSchema>;
export const emptyVisualGuidance = (): VisualDirectionGuidance => ({
  character: "",
  colors: "",
  typography: "",
  graphics: "",
});
export const sameVisualGuidance = (a: VisualDirectionGuidance, b: VisualDirectionGuidance) =>
  (Object.keys(a) as (keyof VisualDirectionGuidance)[]).every((key) => a[key] === b[key]);
const DESCRIPTOR_MESSAGE = "Reference must retain its exact attributed catalog descriptor and selected aspects";
function retainsDescriptor(
  design: InspirationDesign,
  value: {
    brand: string;
    creator: string | null;
    description: string;
    sourceUrl: string | null;
    contentHash: string;
    elements: string[];
  },
) {
  return (
    value.elements.every((element) => (design.elements as string[]).includes(element)) &&
    (["brand", "creator", "description", "sourceUrl", "contentHash"] as const).every(
      (key) => (design[key] ?? null) === value[key],
    )
  );
}
/** Catalog text is attributed guidance, never an owned asset or proof of rights. */
const visualDirectionReferenceSchema = z
  .strictObject({
    // Brands in the gallery have no designer credit or source link yet: null.
    referenceId: z.uuid(),
    brand: z.string().min(1).max(200),
    creator: z.string().min(1).max(200).nullable(),
    description: z.string().min(1).max(2000),
    sourceUrl: z.url().max(2048).nullable(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/u),
    ensemble: z.boolean(),
    elements: z.array(referenceElementSchema).max(6),
  })
  .superRefine((value, ctx) => {
    // An uploaded entry is not in the shipped catalog: the overview checks it below,
    // where the catalog state that describes it is at hand.
    const design = resolveInspirationCatalog().base(value.referenceId);
    if (
      !hasInspirationChoice(value) ||
      new Set(value.elements).size !== value.elements.length ||
      (design && !retainsDescriptor(design, value))
    )
      ctx.addIssue({ code: "custom", message: DESCRIPTOR_MESSAGE });
  });
export const reviewedVisualDirectionSchema = z
  .strictObject({
    id: z.uuid(),
    ownerId: z.uuid(),
    projectId: z.uuid(),
    revision: revision.min(1),
    projectRevision: revision.min(1),
    selectionRevision: revision,
    catalogVersion: z.literal(INSPIRATION_CATALOG_VERSION),
    guidance: visualDirectionGuidanceSchema,
    references: z.array(visualDirectionReferenceSchema).max(15),
    reviewedAt: z.iso.datetime({ offset: true }),
  })
  .superRefine((value, ctx) => {
    if (
      new Set(value.references.map((row) => row.referenceId)).size !== value.references.length ||
      (!value.references.length && !Object.values(value.guidance).some(Boolean))
    )
      ctx.addIssue({ code: "custom", message: "Review requires saved inspiration or written guidance" });
  });
type ReviewedVisualDirection = z.infer<typeof reviewedVisualDirectionSchema>;
export const reviewVisualDirectionSchema = z.strictObject({
  expectedRevision: revision,
  expectedProjectRevision: revision.min(1),
  expectedSelectionRevision: revision,
  catalogVersion: z.literal(INSPIRATION_CATALOG_VERSION),
  guidance: visualDirectionGuidanceSchema,
});
export function visualDirectionReferences(inspiration: InspirationOverview) {
  const catalog = resolveInspirationCatalog(inspiration.catalog);
  return inspiration.choices
    .filter(hasInspirationChoice)
    .map((choice) => {
      const design = catalog.base(choice.referenceId)!;
      return visualDirectionReferenceSchema.parse({
        referenceId: choice.referenceId,
        brand: design.brand,
        creator: design.creator ?? null,
        description: design.description,
        sourceUrl: design.sourceUrl ?? null,
        contentHash: design.contentHash,
        ensemble: choice.ensemble,
        elements: choice.elements,
      });
    })
    .sort((a, b) => a.referenceId.localeCompare(b.referenceId));
}
function visualDirectionIsCurrent(value: ReviewedVisualDirection, inspiration: InspirationOverview) {
  return (
    value.ownerId === inspiration.ownerId &&
    value.projectId === inspiration.projectId &&
    value.projectRevision === inspiration.projectRevision &&
    value.selectionRevision === inspiration.selectionRevision &&
    value.catalogVersion === inspiration.catalogVersion
  );
}
export const visualDirectionOverviewSchema = z
  .strictObject({
    inspiration: inspirationOverviewSchema,
    current: reviewedVisualDirectionSchema.nullable(),
    history: z.array(reviewedVisualDirectionSchema).max(20),
    hasEarlierHistory: z.boolean(),
    stale: z.boolean(),
  })
  .superRefine((value, ctx) => {
    const rows = [value.current, ...value.history].filter((row): row is ReviewedVisualDirection => !!row);
    const catalog = resolveInspirationCatalog(value.inspiration.catalog);
    for (const reference of rows.flatMap((row) => row.references)) {
      const design = catalog.base(reference.referenceId);
      if (!design || !retainsDescriptor(design, reference))
        ctx.addIssue({ code: "custom", message: DESCRIPTOR_MESSAGE });
    }
    if (
      rows.some((row) => row.ownerId !== value.inspiration.ownerId || row.projectId !== value.inspiration.projectId) ||
      new Set(rows.map((row) => row.id)).size !== rows.length ||
      value.history.some(
        (row, index) => row.revision >= (index ? value.history[index - 1]!.revision : (value.current?.revision ?? 0)),
      ) ||
      value.stale !== Boolean(value.current && !visualDirectionIsCurrent(value.current, value.inspiration))
    )
      ctx.addIssue({
        code: "custom",
        message: "Reviewed direction history must bind this owned project and its current inputs",
      });
  });
export type VisualDirectionOverview = z.infer<typeof visualDirectionOverviewSchema>;
