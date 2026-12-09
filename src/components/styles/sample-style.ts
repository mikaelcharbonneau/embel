import { rulesByHeading, type StyleRule, type StyleRuleHeading } from "@/domain/custom-styles";
import type { BoardImage, BuiltStyle } from "./studio-state";

/**
 * Phase 1 stand-in for Build style: a fixed example rule sheet, a palette taken from the board's own colours and a
 * name from the first images. Nothing here reads the pictures; the screen says so beside the rules.
 */

const EXAMPLE_RULES: Record<StyleRuleHeading, [StyleRule["level"], string][]> = {
  logo: [
    ["must", "A simple wordmark in a light, classic serif"],
    ["should", "A small rounded symbol that can sit alone"],
    ["never", "Heavy outlines, gradients or shine"],
  ],
  type: [
    ["must", "Classic serif headings at a light weight"],
    ["should", "A plain sans serif for small text"],
    ["never", "Condensed or decorative display faces"],
  ],
  colour: [
    ["must", "A warm off-white ground with earthy browns"],
    ["should", "One muted olive green as an accent"],
    ["never", "Bright, saturated colour or pure black"],
  ],
  layout: [
    ["must", "Generous empty space around one subject"],
    ["should", "Calm, centred compositions"],
    ["never", "Crowded grids or many competing elements"],
  ],
  imagery: [
    ["must", "Soft daylight with gentle shadows"],
    ["should", "Natural materials up close: linen, oak, clay"],
    ["never", "Studio flash, gloss or heavy retouching"],
  ],
};

const FALLBACK_PALETTE = ["#efe8dc", "#cdbfa6", "#8c6a4a", "#6f7559", "#2e2a25"];
// In lightness order: the olive green (#6f7559) is a little lighter than the clay brown (#8c6a4a).
const PALETTE_NAMES = ["Ground", "Sand", "Olive", "Clay", "Ink"];

/** Distinct colours from the board, lightest first, filled up to five from a neutral set. */
function paletteFrom(board: readonly BoardImage[]) {
  const seen = new Set<string>();
  const colours: string[] = [];
  for (const hex of [...board.map((image) => image.colour), ...FALLBACK_PALETTE]) {
    const value = hex?.toLowerCase();
    if (!value || seen.has(value) || !/^#[0-9a-f]{6}$/u.test(value)) continue;
    seen.add(value);
    colours.push(value);
    if (colours.length === 5) break;
  }
  return colours
    .sort((a, b) => lightness(b) - lightness(a))
    .map((hex, index) => ({ hex, name: PALETTE_NAMES[index] ?? null }));
}

function lightness(hex: string) {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Small words a photo's description starts with ("a", "the", "close-up of"), skipped when naming. */
const FILLER = new Set([
  "the",
  "and",
  "with",
  "for",
  "from",
  "that",
  "this",
  "some",
  "two",
  "three",
  "photo",
  "close",
  "view",
]);

function nameFrom(board: readonly BoardImage[]) {
  const words = board
    .map((image) => image.label.split(/[\s,.:;-]+/u).find((word) => word.length > 2 && !FILLER.has(word.toLowerCase())))
    .filter((word): word is string => Boolean(word));
  const [first, second] = [...new Set(words.map((word) => word.toLowerCase()))];
  if (!first) return "Untitled style";
  const name = second ? `${first} and ${second}` : first;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function sampleBuiltStyle(board: readonly BoardImage[], newId: () => string): BuiltStyle {
  const hasBranding = board.some((image) => image.origin === "library");
  const rules = (Object.keys(EXAMPLE_RULES) as StyleRuleHeading[]).flatMap((heading) =>
    EXAMPLE_RULES[heading].map(([level, text]) => ({
      id: newId(),
      heading,
      level,
      text,
      // With no branding image on the board, Logo and Type can only be guessed from the other pictures.
      inferred: !hasBranding && (heading === "logo" || heading === "type"),
    })),
  );
  return { name: nameFrom(board), palette: paletteFrom(board), rules };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const sentence = (parts: string[]) => parts.map(lowerFirst).join("; ");

/**
 * The style prompt, written from the rules in the style library's order: a mood line, the logo, what the style
 * has (MUST, then SHOULD), then what it never has as "No ..." exclusions.
 */
export function writeStylePrompt(name: string, rules: readonly StyleRule[]) {
  const usable = rules.filter((rule) => rule.text.trim());
  const grouped = rulesByHeading(usable);
  const logo = grouped.logo.filter((rule) => rule.level !== "never").map((rule) => rule.text.trim());
  const rest = usable.filter((rule) => rule.heading !== "logo");
  const musts = rest.filter((rule) => rule.level === "must").map((rule) => rule.text.trim());
  const shoulds = rest.filter((rule) => rule.level === "should").map((rule) => rule.text.trim());
  const nevers = usable.filter((rule) => rule.level === "never").map((rule) => rule.text.trim());
  const parts = [`A ${lowerFirst(name.trim() || "custom")} look.`];
  if (logo.length) parts.push(`The logo: ${sentence(logo)}.`);
  if (musts.length) parts.push(`It has ${sentence(musts)}.`);
  if (shoulds.length) parts.push(`Often ${sentence(shoulds)}.`);
  if (nevers.length) parts.push(`No ${nevers.map(lowerFirst).join("; no ")}.`);
  return parts.join(" ");
}
