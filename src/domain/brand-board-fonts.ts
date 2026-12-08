// The character coverage of each font, compacted from public/fonts/brand/provenance.json by
// scripts/build-brand-font-coverage.mjs (the full record is too large to ship to the browser).
import fontCoverage from "./brand-board-font-coverage.json" with { type: "json" };

/** Original, unmodified OFL variable faces. Generation and downloads share the
 * same inspected coverage; no system-font substitution is allowed. */
export const BRAND_BOARD_FONTS = [
  {
    family: "Geist",
    id: "geist",
    minWeight: 100,
    maxWeight: 900,
    sha256: "cdcc4815cbf5f9882fa74e48f8ab410a0495781a58ff7316570f664e7e987753",
    url: "https://vercel.com/font",
    file: "/fonts/brand/geist-variable.ttf",
  },
  {
    family: "Geist Mono",
    id: "geist-mono",
    minWeight: 100,
    maxWeight: 900,
    sha256: "0e1af3f507a1c8dfbb03d13ffad585834cd45ed7ccb78c756c7ce7873d180d30",
    url: "https://vercel.com/font",
    file: "/fonts/brand/geist-mono-variable.ttf",
  },
  {
    family: "Lora",
    id: "lora",
    minWeight: 400,
    maxWeight: 700,
    sha256: "822a6621ccbe8d97d20ac88c1c41f5615c9c2c202eaa75f272cd452aac6475a7",
    url: "https://fonts.google.com/specimen/Lora",
    file: "/fonts/brand/lora-variable.ttf",
  },
  {
    family: "Fraunces",
    id: "fraunces",
    minWeight: 100,
    maxWeight: 900,
    sha256: "177ff6c0f14e5550a3c624247cd1189611d4eb65d000b14944c63d967958abbb",
    url: "https://fonts.google.com/specimen/Fraunces",
    file: "/fonts/brand/fraunces-variable.ttf",
  },
  {
    family: "Manrope",
    id: "manrope",
    minWeight: 200,
    maxWeight: 800,
    sha256: "3ae11c49db0455a3cc33e37d380f20fdb8c7f8b41dc07625c177e3d87a9d6ae6",
    url: "https://fonts.google.com/specimen/Manrope",
    file: "/fonts/brand/manrope-variable.ttf",
  },
  {
    family: "Noto Sans",
    id: "noto-sans",
    minWeight: 100,
    maxWeight: 900,
    sha256: "bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d",
    url: "https://fonts.google.com/specimen/Noto+Sans",
    file: "/fonts/brand/noto-sans-variable.ttf",
  },
  {
    family: "Noto Sans JP",
    id: "noto-sans-jp",
    minWeight: 100,
    maxWeight: 900,
    sha256: "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f",
    url: "https://fonts.google.com/specimen/Noto+Sans+JP",
    file: "/fonts/brand/noto-sans-jp-variable.ttf",
  },
  {
    family: "Noto Sans SC",
    id: "noto-sans-sc",
    minWeight: 100,
    maxWeight: 900,
    sha256: "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
    url: "https://fonts.google.com/specimen/Noto+Sans+SC",
    file: "/fonts/brand/noto-sans-sc-variable.ttf",
  },
  {
    family: "Noto Sans TC",
    id: "noto-sans-tc",
    minWeight: 100,
    maxWeight: 900,
    sha256: "864727d210d54f2537bbe23b3a839436c3992af72de9322af5270897246bd44f",
    url: "https://fonts.google.com/specimen/Noto+Sans+TC",
    file: "/fonts/brand/noto-sans-tc-variable.ttf",
  },
  {
    family: "Noto Sans KR",
    id: "noto-sans-kr",
    minWeight: 100,
    maxWeight: 900,
    sha256: "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252",
    url: "https://fonts.google.com/specimen/Noto+Sans+KR",
    file: "/fonts/brand/noto-sans-kr-variable.ttf",
  },
  {
    family: "Noto Sans Arabic",
    id: "noto-sans-arabic",
    minWeight: 100,
    maxWeight: 900,
    sha256: "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e",
    url: "https://fonts.google.com/specimen/Noto+Sans+Arabic",
    file: "/fonts/brand/noto-sans-arabic-variable.ttf",
  },
  {
    family: "Noto Sans Hebrew",
    id: "noto-sans-hebrew",
    minWeight: 100,
    maxWeight: 900,
    sha256: "7ef36a2c3593758cdb622e1bdef4f84523e92fbc3ccc667438dd80ff54c2de88",
    url: "https://fonts.google.com/specimen/Noto+Sans+Hebrew",
    file: "/fonts/brand/noto-sans-hebrew-variable.ttf",
  },
  {
    family: "Noto Sans Devanagari",
    id: "noto-sans-devanagari",
    minWeight: 100,
    maxWeight: 900,
    sha256: "14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e",
    url: "https://fonts.google.com/specimen/Noto+Sans+Devanagari",
    file: "/fonts/brand/noto-sans-devanagari-variable.ttf",
  },
  {
    family: "Noto Sans Bengali",
    id: "noto-sans-bengali",
    minWeight: 100,
    maxWeight: 900,
    sha256: "dcd42978094e584a849c84a51450eeac40c8826057d566ea6d4b9627a403a05a",
    url: "https://fonts.google.com/specimen/Noto+Sans+Bengali",
    file: "/fonts/brand/noto-sans-bengali-variable.ttf",
  },
  {
    family: "Noto Sans Gurmukhi",
    id: "noto-sans-gurmukhi",
    minWeight: 100,
    maxWeight: 900,
    sha256: "1e6f728fa620e566f842d81e220265813faa12771214765d289c98e035adc5f2",
    url: "https://fonts.google.com/specimen/Noto+Sans+Gurmukhi",
    file: "/fonts/brand/noto-sans-gurmukhi-variable.ttf",
  },
  {
    family: "Noto Sans Gujarati",
    id: "noto-sans-gujarati",
    minWeight: 100,
    maxWeight: 900,
    sha256: "9901d8552f1dd5d2c50dbd4caa6f6e174e74e8264f06594ab259ae6e7b1ac428",
    url: "https://fonts.google.com/specimen/Noto+Sans+Gujarati",
    file: "/fonts/brand/noto-sans-gujarati-variable.ttf",
  },
  {
    family: "Noto Sans Tamil",
    id: "noto-sans-tamil",
    minWeight: 100,
    maxWeight: 900,
    sha256: "aa3a9b321f4b0bb2c40203ffbde9af89713227866e0e13f76e5b9eeea727cf88",
    url: "https://fonts.google.com/specimen/Noto+Sans+Tamil",
    file: "/fonts/brand/noto-sans-tamil-variable.ttf",
  },
  {
    family: "Noto Sans Telugu",
    id: "noto-sans-telugu",
    minWeight: 100,
    maxWeight: 900,
    sha256: "e618af7bf999df192ed4f388eba2e563f2b5015034e9cbb317b5bd793bd7334d",
    url: "https://fonts.google.com/specimen/Noto+Sans+Telugu",
    file: "/fonts/brand/noto-sans-telugu-variable.ttf",
  },
  {
    family: "Noto Sans Kannada",
    id: "noto-sans-kannada",
    minWeight: 100,
    maxWeight: 900,
    sha256: "cca4f3b3a8cb12fb261f1b43baf5d2f7f59d90fe123d41f0065ed3a183997ec9",
    url: "https://fonts.google.com/specimen/Noto+Sans+Kannada",
    file: "/fonts/brand/noto-sans-kannada-variable.ttf",
  },
  {
    family: "Noto Sans Malayalam",
    id: "noto-sans-malayalam",
    minWeight: 100,
    maxWeight: 900,
    sha256: "312e0e7c3cc15fa09eb42a8f749eeb246b593ed420e3c81aafe8d910c3a6fb56",
    url: "https://fonts.google.com/specimen/Noto+Sans+Malayalam",
    file: "/fonts/brand/noto-sans-malayalam-variable.ttf",
  },
  {
    family: "Noto Sans Sinhala",
    id: "noto-sans-sinhala",
    minWeight: 100,
    maxWeight: 900,
    sha256: "9bd93e407a278075be403324063bc94a7e306c44de4df81214e932330c22eecf",
    url: "https://fonts.google.com/specimen/Noto+Sans+Sinhala",
    file: "/fonts/brand/noto-sans-sinhala-variable.ttf",
  },
  {
    family: "Noto Sans Thai",
    id: "noto-sans-thai",
    minWeight: 100,
    maxWeight: 900,
    sha256: "5a1c559bb539583c8a1fd99d1c5b9491e5e14478c9cd2bd0970d5c3096cc9ef8",
    url: "https://fonts.google.com/specimen/Noto+Sans+Thai",
    file: "/fonts/brand/noto-sans-thai-variable.ttf",
  },
  {
    family: "Noto Sans Lao",
    id: "noto-sans-lao",
    minWeight: 100,
    maxWeight: 900,
    sha256: "9608b94603a82d09a8038946f9775242f99e3b3459b7f1e4d5b335b578cd7ab3",
    url: "https://fonts.google.com/specimen/Noto+Sans+Lao",
    file: "/fonts/brand/noto-sans-lao-variable.ttf",
  },
  {
    family: "Noto Sans Myanmar",
    id: "noto-sans-myanmar",
    minWeight: 100,
    maxWeight: 900,
    sha256: "7abbbfbe2514105d7ce94937aee3feb2ba89b73a256c8b77b5866bd9b83e32ec",
    url: "https://fonts.google.com/specimen/Noto+Sans+Myanmar",
    file: "/fonts/brand/noto-sans-myanmar-variable.ttf",
  },
  {
    family: "Noto Sans Khmer",
    id: "noto-sans-khmer",
    minWeight: 100,
    maxWeight: 900,
    sha256: "f37a8431a0c5d5ed2f81a767417546aca576a81fb7eff9c924d46aecf828f2ca",
    url: "https://fonts.google.com/specimen/Noto+Sans+Khmer",
    file: "/fonts/brand/noto-sans-khmer-variable.ttf",
  },
  {
    family: "Noto Sans Armenian",
    id: "noto-sans-armenian",
    minWeight: 100,
    maxWeight: 900,
    sha256: "0870908d8318435a5daf1cd280ae15063f990cd9ad60f3e94c734ce9e1ffef71",
    url: "https://fonts.google.com/specimen/Noto+Sans+Armenian",
    file: "/fonts/brand/noto-sans-armenian-variable.ttf",
  },
  {
    family: "Noto Sans Georgian",
    id: "noto-sans-georgian",
    minWeight: 100,
    maxWeight: 900,
    sha256: "dc591156f36842d38996c4a7a17fee9bb58e45da3e2cac7a31b7d33de700adb9",
    url: "https://fonts.google.com/specimen/Noto+Sans+Georgian",
    file: "/fonts/brand/noto-sans-georgian-variable.ttf",
  },
  {
    family: "Noto Sans Ethiopic",
    id: "noto-sans-ethiopic",
    minWeight: 100,
    maxWeight: 900,
    sha256: "0dbccc00b22d180ebd6a4bd8a733918a29e709fa6798023adc3e6cd40da65077",
    url: "https://fonts.google.com/specimen/Noto+Sans+Ethiopic",
    file: "/fonts/brand/noto-sans-ethiopic-variable.ttf",
  },
] as const;

export type BrandBoardFont = (typeof BRAND_BOARD_FONTS)[number];
export type BrandBoardFontFamily = BrandBoardFont["family"];
/** Decodes one font's ranges from the compact form described in scripts/build-brand-font-coverage.mjs. */
export function decodeFontCoverage(encoded: string): [number, number][] {
  let previous = 0;
  return encoded.split(",").map((pair) => {
    const [gap, length = "0"] = pair.split(".");
    const start = previous + parseInt(gap!, 36);
    previous = start + parseInt(length, 36);
    return [start, previous];
  });
}
type InspectedFont = { byteLength: number; characterRanges: [number, number][] };
const coverage: Record<string, { byteLength: number; ranges: string }> = fontCoverage;
const inspectedFonts = new Map<string, InspectedFont>();
/** Decoded on first use, so modules that never check text pay nothing. */
function inspectedFont(id: string): InspectedFont | undefined {
  const cached = inspectedFonts.get(id);
  if (cached) return cached;
  const entry = coverage[id];
  if (!entry) return undefined;
  const font = { byteLength: entry.byteLength, characterRanges: decodeFontCoverage(entry.ranges) };
  inspectedFonts.set(id, font);
  return font;
}

export function brandBoardFont(family: string): BrandBoardFont | null {
  return BRAND_BOARD_FONTS.find((font) => font.family === family) ?? null;
}
export function brandBoardFontByteLength(font: BrandBoardFont): number {
  return inspectedFont(font.id)?.byteLength ?? 0;
}
export function fontSupportsBrandText(font: BrandBoardFont, text: string): boolean {
  const ranges = inspectedFont(font.id)?.characterRanges;
  if (!ranges) return false;
  return [...text].every((character) => {
    const code = character.codePointAt(0)!;
    // Bidi controls can override the spelling's natural direction. Joiners used
    // by Arabic and Indic scripts remain allowed when the selected font has them.
    if (
      code < 32 ||
      (code >= 127 && code <= 159) ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x2028 && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    )
      return false;
    let low = 0,
      high = ranges.length - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1,
        [start, end] = ranges[middle]!;
      if (code < start!) high = middle - 1;
      else if (code > end!) low = middle + 1;
      else return true;
    }
    return false;
  });
}
/** Keep ordinary Latin request bodies unchanged. Other scripts receive only
 * exact font families that can render the whole name, including mixed Latin. */
export function brandBoardFontsForText(text: string): readonly BrandBoardFont[] {
  const original = BRAND_BOARD_FONTS.slice(0, 5);
  return original.every((font) => fontSupportsBrandText(font, text))
    ? original
    : BRAND_BOARD_FONTS.filter((font) => fontSupportsBrandText(font, text));
}
export function brandTextReadiness(text: string): { supported: boolean; message: string | null } {
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(text))
    return { supported: false, message: "Enter a brand name before generating." };
  const supported = brandBoardFontsForText(text).length > 0;
  return {
    supported,
    message: supported
      ? null
      : "Some characters in this name cannot yet be rendered in downloadable brand assets. Remove unsupported symbols or emoji, or use a supported spelling before generating.",
  };
}
/** The first strong letter determines the text run's base direction. Each run
 * remains isolated so mixed Latin and right-to-left names keep their spelling. */
export function brandTextDirection(text: string): "ltr" | "rtl" {
  for (const character of text)
    if (/\p{L}/u.test(character)) return /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(character) ? "rtl" : "ltr";
  return "ltr";
}
export function supportedBrandBoardTypography(
  style: { family: string; weight: number; style: string },
  text?: string,
): boolean {
  const font = brandBoardFont(style.family);
  return (
    !!font &&
    style.style === "normal" &&
    Number.isInteger(style.weight) &&
    style.weight >= font.minWeight &&
    style.weight <= font.maxWeight &&
    (text === undefined || fontSupportsBrandText(font, text))
  );
}
