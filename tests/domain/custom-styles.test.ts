import { describe, expect, it } from "vitest";
import {
  canBuildStyle,
  customStyleSchema,
  nextRuleLevel,
  rulesByHeading,
  STYLE_RULE_HEADINGS,
  stockPhotoSchema,
  stockSearchRequestSchema,
  styleBoardItemSchema,
  type StyleRule,
} from "@/domain/custom-styles";

const photo = {
  provider: "unsplash",
  id: "abc123",
  imageUrl: "https://images.unsplash.com/photo-1?ixid=x&w=1080",
  thumbUrl: "https://images.unsplash.com/photo-1?ixid=x&w=400",
  width: 4000,
  height: 3000,
  colour: "#c0a080",
  alt: "Linen in morning light",
  photographerName: "A. Photographer",
  photographerUrl: "https://unsplash.com/@someone",
  photoUrl: "https://unsplash.com/photos/abc123",
  downloadLocation: "https://api.unsplash.com/photos/abc123/download?ixid=x",
} as const;

const rule = (heading: StyleRule["heading"], id: string): StyleRule => ({
  id,
  heading,
  level: "must",
  text: "Warm, low daylight",
  inferred: false,
});

describe("custom style shapes", () => {
  it("accepts an Unsplash photo and refuses a plain http address", () => {
    expect(stockPhotoSchema.parse(photo).id).toBe("abc123");
    expect(stockPhotoSchema.safeParse({ ...photo, imageUrl: "http://images.unsplash.com/x" }).success).toBe(false);
  });

  it("fills search defaults and refuses an empty query", () => {
    expect(stockSearchRequestSchema.parse({ query: " linen " })).toEqual({
      query: "linen",
      page: 1,
      perPage: 30,
      orientation: null,
      color: null,
    });
    expect(stockSearchRequestSchema.safeParse({ query: "   " }).success).toBe(false);
  });

  it("keeps a board item's source, place and note", () => {
    const item = styleBoardItemSchema.parse({
      id: "6f1c3d1e-8f61-4c39-9b8e-0d0b7b3c2a10",
      source: { kind: "stock", photo },
      x: 120,
      y: -40,
      w: 220,
      z: 3,
      note: "The soft shadows",
      addedAt: "2026-12-08T19:00:00Z",
    });
    expect(item.source.kind).toBe("stock");
    expect(styleBoardItemSchema.safeParse({ ...item, note: "x".repeat(501) }).success).toBe(false);
  });

  it("refuses unknown fields on a style", () => {
    const style = {
      id: "6f1c3d1e-8f61-4c39-9b8e-0d0b7b3c2a11",
      workspaceId: "6f1c3d1e-8f61-4c39-9b8e-0d0b7b3c2a12",
      createdBy: "6f1c3d1e-8f61-4c39-9b8e-0d0b7b3c2a13",
      name: "Morning linen",
      description: null,
      status: "draft",
      palette: [{ hex: "#EBE3D6", name: null }],
      rules: [],
      stylePrompt: null,
      boardNote: null,
      coverItemId: null,
      revision: 1,
      createdAt: "2026-12-08T19:00:00Z",
      updatedAt: "2026-12-08T19:00:00Z",
    };
    expect(customStyleSchema.parse(style).name).toBe("Morning linen");
    expect(customStyleSchema.safeParse({ ...style, ownerId: style.createdBy }).success).toBe(false);
  });

  it("groups rules in heading order, cycles levels and needs three images to build", () => {
    const grouped = rulesByHeading([rule("imagery", "a"), rule("logo", "b")]);
    expect(Object.keys(grouped)).toEqual([...STYLE_RULE_HEADINGS]);
    expect(grouped.logo.map((r) => r.id)).toEqual(["b"]);
    expect([nextRuleLevel("must"), nextRuleLevel("should"), nextRuleLevel("never")]).toEqual([
      "should",
      "never",
      "must",
    ]);
    expect(canBuildStyle([1, 2])).toBe(false);
    expect(canBuildStyle([1, 2, 3])).toBe(true);
  });
});
