import { z } from "zod";
import { brandBoardContrastRatio, type BrandBoardApplicationDesign } from "./brand-board-design";

/**
 * The composition of one Creative direction, declared by the specification so it can be
 * compared with the directions Embel made just before it. The December 2026 visual review
 * found three unrelated brands sharing the same photo and text split (reversed), the same
 * tilted signature and the same tight headline spacing: "if moving the image and changing
 * the colours produces the next identity, rebuild the composition". These fields name
 * exactly those choices, so a repeat can be caught before a board is drawn.
 */
export const layoutPlanSchema = z.strictObject({
  /** Where the main image sits against the words. */
  imagePlacement: z.enum([
    "none",
    "left",
    "right",
    "top",
    "bottom",
    "full_bleed_behind_text",
    "inset_framed",
    "grid_of_images",
  ]),
  /** Share of the main area given to imagery, 0 to 100 (0 with no image). */
  imageShare: z.number().int().min(0).max(100),
  /** Angle of the logo or signature in degrees: 0 is level, positive rises to the right. */
  logoAngle: z.number().int().min(-45).max(45),
  /** Letter spacing of the main headline. */
  headlineTracking: z.enum(["tight", "normal", "wide"]),
  headlineScale: z.enum(["small", "medium", "large", "oversized"]),
  alignment: z.enum(["left", "centered", "right", "mixed"]),
  grid: z.enum(["single_column", "two_column", "three_or_more_columns", "modular", "asymmetric", "freeform"]),
});
export type LayoutPlan = z.infer<typeof layoutPlanSchema>;

/** What one direction's layout is compared on: its plan, the renderer's layout and
 * graphic choices, and whether its background is light or dark. Nothing about the brand
 * itself (name, words, colours) is kept, so fingerprints can be compared across brands. */
export const layoutFingerprintSchema = z.strictObject({
  plan: layoutPlanSchema,
  layout: z.enum(["editorial", "centered", "split"]),
  graphic: z.enum(["none", "rounded_shapes", "fine_lines", "bold_blocks"]),
  ground: z.enum(["light", "dark"]),
});
export type LayoutFingerprint = z.infer<typeof layoutFingerprintSchema>;

/** Light when dark text reads better on the background than white text does. */
export function backgroundGround(hex: string): "light" | "dark" {
  return brandBoardContrastRatio(hex, "#000000") >= brandBoardContrastRatio(hex, "#FFFFFF") ? "light" : "dark";
}

/** The fingerprint of a specification, or null when it declares no layout plan
 * (directions made before plans were requested). */
export function layoutFingerprint(specification: {
  layoutPlan?: LayoutPlan | undefined;
  applicationDesign?: BrandBoardApplicationDesign | undefined;
  components: { colors: { swatches: readonly { key: string; hex: string }[] } };
}): LayoutFingerprint | null {
  const { layoutPlan, applicationDesign } = specification;
  if (!layoutPlan || !applicationDesign) return null;
  const background = specification.components.colors.swatches.find(
    (swatch) => swatch.key === applicationDesign.paletteRoles.background,
  );
  if (!background) return null;
  return {
    plan: layoutPlan,
    layout: applicationDesign.layout,
    graphic: applicationDesign.graphic,
    ground: backgroundGround(background.hex),
  };
}

/** Why a layout counts as a repeat. */
export type LayoutRepeatReason = "image_split" | "logo_angle" | "headline_spacing" | "same_layout";
export type LayoutRepeat = { index: number; reasons: LayoutRepeatReason[] };

/** Split ratios closer than this (in points of 100) count as the same split. */
export const SPLIT_TOLERANCE = 6;
/** Logo angles closer than this (degrees) count as the same tilt. */
export const ANGLE_TOLERANCE = 4;
/** A logo tilted less than this is treated as level. */
export const LEVEL_ANGLE = 2;
/** Of the ten coarse choices compared, this many equal ones make the same layout. */
export const SAME_LAYOUT_MATCHES = 7;

/** Mirroring doesn't make a new layout: image left and image right are the same split,
 * and so are image on top and image below. */
function placementFamily(placement: LayoutPlan["imagePlacement"]): string {
  if (placement === "left" || placement === "right") return "side";
  if (placement === "top" || placement === "bottom") return "stacked";
  return placement;
}
/** The larger part of a split, so 54/46 and 46/54 compare as the same split. */
const majorShare = (share: number) => Math.max(share, 100 - share);
const hasImage = (plan: LayoutPlan) => plan.imagePlacement !== "none" && plan.imageShare > 0;

/** The reasons `candidate` repeats `earlier`, empty when it doesn't. */
export function layoutRepeatReasons(candidate: LayoutFingerprint, earlier: LayoutFingerprint): LayoutRepeatReason[] {
  const a = candidate.plan,
    b = earlier.plan;
  const reasons: LayoutRepeatReason[] = [];
  const sameFamily = placementFamily(a.imagePlacement) === placementFamily(b.imagePlacement);
  const sameSplit = Math.abs(majorShare(a.imageShare) - majorShare(b.imageShare)) <= SPLIT_TOLERANCE;
  if (hasImage(a) && hasImage(b) && sameFamily && sameSplit) reasons.push("image_split");
  if (
    Math.abs(a.logoAngle) >= LEVEL_ANGLE &&
    Math.abs(b.logoAngle) >= LEVEL_ANGLE &&
    Math.abs(a.logoAngle - b.logoAngle) <= ANGLE_TOLERANCE
  )
    reasons.push("logo_angle");
  if (a.headlineTracking !== "normal" && a.headlineTracking === b.headlineTracking) reasons.push("headline_spacing");
  const matches = [
    sameFamily,
    sameSplit,
    Math.abs(a.logoAngle) < LEVEL_ANGLE === Math.abs(b.logoAngle) < LEVEL_ANGLE,
    a.headlineTracking === b.headlineTracking,
    a.headlineScale === b.headlineScale,
    a.alignment === b.alignment,
    a.grid === b.grid,
    candidate.layout === earlier.layout,
    candidate.graphic === earlier.graphic,
    candidate.ground === earlier.ground,
  ].filter(Boolean).length;
  if (matches >= SAME_LAYOUT_MATCHES) reasons.push("same_layout");
  return reasons;
}

/** The first earlier layout the candidate repeats, or null when it differs from all of them. */
export function findLayoutRepeat(
  candidate: LayoutFingerprint,
  earlier: readonly LayoutFingerprint[],
): LayoutRepeat | null {
  for (const [index, fingerprint] of earlier.entries()) {
    const reasons = layoutRepeatReasons(candidate, fingerprint);
    if (reasons.length) return { index, reasons };
  }
  return null;
}

/** Plain words for a repeat, for the model's second try and for logs. */
export const LAYOUT_REPEAT_WORDS: Record<LayoutRepeatReason, string> = {
  image_split: "the same image and text split (a mirrored split counts as the same)",
  logo_angle: "the same logo angle",
  headline_spacing: "the same headline letter spacing",
  same_layout: "nearly the same overall layout",
};
