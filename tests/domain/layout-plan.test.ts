import { describe, expect, it } from "vitest";
import {
  backgroundGround,
  findLayoutRepeat,
  layoutFingerprint,
  layoutRepeatReasons,
  type LayoutFingerprint,
  type LayoutPlan,
} from "../../src/domain/layout-plan";
import { boardSpecification } from "../fixtures/identity-generation";

const plan = (overrides: Partial<LayoutPlan> = {}): LayoutPlan => ({
  imagePlacement: "left",
  imageShare: 54,
  logoAngle: 0,
  headlineTracking: "normal",
  headlineScale: "large",
  alignment: "left",
  grid: "two_column",
  ...overrides,
});
const print = (overrides: Partial<LayoutPlan> = {}, rest: Partial<Omit<LayoutFingerprint, "plan">> = {}) =>
  ({ plan: plan(overrides), layout: "split", graphic: "none", ground: "light", ...rest }) as LayoutFingerprint;

// The three repeats the December 2026 visual review found across tests 07 to 09 (a pool,
// a night bakery and a perfume), written as layout plans.
describe("the repeats from the visual review", () => {
  it("catches the pool and perfume pages' 54/46 split with the photo and text reversed", () => {
    const pool = print({ imagePlacement: "left", imageShare: 54, grid: "two_column" });
    const perfume = print(
      { imagePlacement: "right", imageShare: 46, grid: "asymmetric", headlineScale: "medium" },
      { ground: "dark", layout: "editorial", graphic: "fine_lines" },
    );
    expect(layoutRepeatReasons(perfume, pool)).toEqual(["image_split"]);
  });
  it("catches the bakery and pool signatures tilted up at nearly the same angle", () => {
    const pool = print({ imagePlacement: "top", imageShare: 70, logoAngle: 7 });
    const bakery = print(
      { imagePlacement: "none", imageShare: 0, logoAngle: 9, alignment: "centered", grid: "single_column" },
      { layout: "centered", ground: "dark" },
    );
    expect(layoutRepeatReasons(bakery, pool)).toEqual(["logo_angle"]);
  });
  it("catches the same tight headline spacing", () => {
    const first = print({ imagePlacement: "top", imageShare: 70, headlineTracking: "tight" });
    const second = print(
      { imagePlacement: "none", imageShare: 0, headlineTracking: "tight", alignment: "centered" },
      { layout: "centered", ground: "dark", graphic: "bold_blocks" },
    );
    expect(layoutRepeatReasons(second, first)).toEqual(["headline_spacing"]);
  });
  it("catches a layout that only changed its colours", () => {
    const first = print({ imagePlacement: "inset_framed", imageShare: 40 });
    expect(layoutRepeatReasons(print({ imagePlacement: "inset_framed", imageShare: 40 }), first)).toEqual([
      "image_split",
      "same_layout",
    ]);
  });
});

describe("a layout that differs", () => {
  it("passes a different split, a level logo and normal spacing", () => {
    const earlier = print({ imagePlacement: "left", imageShare: 54, logoAngle: 8, headlineTracking: "tight" });
    const different = print(
      {
        imagePlacement: "full_bleed_behind_text",
        imageShare: 100,
        logoAngle: 0,
        headlineTracking: "normal",
        headlineScale: "oversized",
        alignment: "centered",
        grid: "single_column",
      },
      { layout: "centered", ground: "dark", graphic: "bold_blocks" },
    );
    expect(layoutRepeatReasons(different, earlier)).toEqual([]);
    expect(findLayoutRepeat(different, [earlier])).toBeNull();
  });
  it("treats splits more than the tolerance apart, and tilts in opposite directions, as different", () => {
    const earlier = print({ imageShare: 54, logoAngle: 6 });
    const candidate = print(
      { imageShare: 65, logoAngle: -6, grid: "modular", alignment: "centered" },
      { layout: "editorial", ground: "dark" },
    );
    expect(layoutRepeatReasons(candidate, earlier)).toEqual([]);
  });
  it("doesn't count two level logos, two normal headlines or two pages without images as repeats", () => {
    const earlier = print({ imagePlacement: "none", imageShare: 0 });
    const reasons = layoutRepeatReasons(
      print(
        { imagePlacement: "none", imageShare: 0, alignment: "centered", grid: "modular", headlineScale: "oversized" },
        { ground: "dark", layout: "centered" },
      ),
      earlier,
    );
    expect(reasons).toEqual([]);
  });
});

describe("finding a repeat among recent layouts", () => {
  it("names the first recent layout it repeats", () => {
    const recent = [print({ imagePlacement: "none", imageShare: 0 }), print({ logoAngle: 5, imagePlacement: "top" })];
    expect(findLayoutRepeat(print({ logoAngle: 7, imagePlacement: "none", imageShare: 0 }), recent)).toEqual({
      index: 0,
      reasons: ["same_layout"],
    });
  });
});

describe("a specification's fingerprint", () => {
  it("reads the plan, the renderer's choices and a light or dark background", () => {
    expect(layoutFingerprint(boardSpecification(2))).toEqual({
      plan: boardSpecification(2).layoutPlan,
      layout: "centered",
      graphic: "fine_lines",
      ground: "light",
    });
    expect(backgroundGround("#101820")).toBe("dark");
    expect(backgroundGround("#F4EFE6")).toBe("light");
  });
  it("is null for a direction made before layout plans", () => {
    const older = { ...boardSpecification(1), layoutPlan: undefined };
    expect(layoutFingerprint(older)).toBeNull();
  });
});
