import { describe, expect, it } from "vitest";
import provenance from "../../public/fonts/brand/provenance.json";
import coverage from "../../src/domain/brand-board-font-coverage.json";
import {
  BRAND_BOARD_FONTS,
  brandBoardFontByteLength,
  decodeFontCoverage,
  fontSupportsBrandText,
} from "../../src/domain/brand-board-fonts";

describe("compact brand font coverage", () => {
  it("decodes to exactly the inspected provenance ranges (run scripts/build-brand-font-coverage.mjs after changing fonts)", () => {
    const encoded: Record<string, { byteLength: number; ranges: string }> = coverage;
    expect(Object.keys(encoded).sort()).toEqual(provenance.files.map((font) => font.id).sort());
    for (const font of provenance.files) {
      expect(decodeFontCoverage(encoded[font.id]!.ranges)).toEqual(font.characterRanges);
      expect(encoded[font.id]!.byteLength).toBe(font.byteLength);
    }
  });

  it("covers every brand board font", () => {
    for (const font of BRAND_BOARD_FONTS) expect(brandBoardFontByteLength(font)).toBeGreaterThan(0);
    const lora = BRAND_BOARD_FONTS.find((font) => font.id === "lora")!;
    const japanese = BRAND_BOARD_FONTS.find((font) => font.id === "noto-sans-jp")!;
    expect(fontSupportsBrandText(lora, "Orchard Lane")).toBe(true);
    expect(fontSupportsBrandText(lora, "東京")).toBe(false);
    expect(fontSupportsBrandText(japanese, "東京")).toBe(true);
  });
});
