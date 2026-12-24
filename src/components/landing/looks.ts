import type { CSSProperties } from "react";

/**
 * The nine looks the landing page wears. Each one is a creative direction Embel made for one of three invented
 * businesses (design-audit/seed/showcase): its two main colors, its paper and ink, and its two typefaces, as printed
 * on its board. `field` and `panel` say how those colors are combined, so that text always stays readable
 * (tests/client/landing-looks.test.ts checks every pair).
 */
export const lookIds = ["t1", "t2", "t3", "o1", "o2", "o3", "k1", "k2", "k3"] as const;
export type LookId = (typeof lookIds)[number];
export type BrandId = "tidewild" | "orchard" | "kestrel";
export type Letters = "Fraunces" | "Manrope" | "Geist" | "Lora" | "Geist Mono";

export type Look = {
  id: LookId;
  brand: BrandId;
  brandName: string;
  name: string;
  primary: string;
  accent: string;
  heading: Letters;
  body: Letters;
  /** The large surface: its color, the headline's two tones and small text. */
  field: { bg: string; strong: string; soft: string; text: string };
  /** The second surface: its color, its text and what stands out in it. */
  panel: { bg: string; text: string; pick: string };
  /** What the board shows, for people who can't see it. */
  board: string;
};

export const PAPER = "#FBF9F4";
export const INK = "#141414";

const names: Record<BrandId, string> = {
  tidewild: "Tidewild Hot Sauce",
  orchard: "Orchard Lane Cider",
  kestrel: "Kestrel Analytics",
};

const look = (value: Omit<Look, "brandName">): Look => ({ ...value, brandName: names[value.brand] });

export const looks: Record<LookId, Look> = {
  t1: look({
    id: "t1",
    brand: "tidewild",
    name: "Bold market color",
    primary: "#D7263D",
    accent: "#1B998B",
    heading: "Manrope",
    body: "Geist",
    field: { bg: "#D7263D", strong: PAPER, soft: INK, text: PAPER },
    panel: { bg: "#1B998B", text: INK, pick: PAPER },
    board:
      "The logo beside red and sea green shapes, a pattern of waves and peppers, a bottle, a market stall and a post.",
  }),
  t2: look({
    id: "t2",
    brand: "tidewild",
    name: "Coastal craft",
    primary: "#F46036",
    accent: "#2E294E",
    heading: "Fraunces",
    body: "Lora",
    field: { bg: "#F46036", strong: "#2E294E", soft: PAPER, text: INK },
    panel: { bg: "#2E294E", text: PAPER, pick: "#F46036" },
    board:
      "The logo over an engraved coast with a lighthouse, three bottles by the sea, a dark blue gift box and a recipe card.",
  }),
  t3: look({
    id: "t3",
    brand: "tidewild",
    name: "Graphic heat",
    primary: "#1F3A5F",
    accent: "#F7B32B",
    heading: "Geist",
    body: "Geist Mono",
    field: { bg: "#1F3A5F", strong: PAPER, soft: "#F7B32B", text: PAPER },
    panel: { bg: "#F7B32B", text: INK, pick: "#1F3A5F" },
    board: "The logo above navy and yellow stripes, a bottle on the rocks, a delivery box and a website on a laptop.",
  }),
  o1: look({
    id: "o1",
    brand: "orchard",
    name: "Rustic orchard heritage",
    primary: "#3B4A2A",
    accent: "#C8553D",
    heading: "Fraunces",
    body: "Manrope",
    field: { bg: "#3B4A2A", strong: PAPER, soft: "#BFC4AE", text: PAPER },
    panel: { bg: PAPER, text: "#3B4A2A", pick: "#C8553D" },
    board: "The logo in leaf green on torn paper, drawn apples, a bottle, a stamped crate and a chalkboard menu.",
  }),
  o2: look({
    id: "o2",
    brand: "orchard",
    name: "Understated cellar elegance",
    primary: "#7A2E2E",
    accent: "#E8D9B5",
    heading: "Lora",
    body: "Geist",
    field: { bg: "#7A2E2E", strong: PAPER, soft: "#E8D9B5", text: PAPER },
    panel: { bg: "#E8D9B5", text: "#7A2E2E", pick: INK },
    board: "The logo centered over fine burgundy rules, a shelf card, a restaurant menu and a gift in printed paper.",
  }),
  o3: look({
    id: "o3",
    brand: "orchard",
    name: "Bright Townships summer",
    primary: "#1F3B4D",
    accent: "#D9A441",
    heading: "Manrope",
    body: "Lora",
    field: { bg: "#1F3B4D", strong: PAPER, soft: "#D9A441", text: PAPER },
    panel: { bg: "#D9A441", text: INK, pick: "#1F3B4D" },
    board: "The logo above geometric apple slices and lake waves, a can by the water, a market banner and a post.",
  }),
  k1: look({
    id: "k1",
    brand: "kestrel",
    name: "Precision at altitude",
    primary: "#0F2A3D",
    accent: "#F2A541",
    heading: "Manrope",
    body: "Geist",
    field: { bg: "#0F2A3D", strong: PAPER, soft: "#F2A541", text: PAPER },
    panel: { bg: "#F2A541", text: "#0F2A3D", pick: INK },
    board:
      "The logo over mountains at dusk with a rising amber line, a dashboard, business cards and a trade fair stand.",
  }),
  k2: look({
    id: "k2",
    brand: "kestrel",
    name: "Night operations",
    primary: "#1B1B1F",
    accent: "#3DDC97",
    heading: "Geist",
    body: "Geist Mono",
    field: { bg: "#1B1B1F", strong: PAPER, soft: "#3DDC97", text: PAPER },
    panel: { bg: "#3DDC97", text: "#1B1B1F", pick: INK },
    board: "The logo on near black with a glowing green route, a phone app, a hoodie and a company page.",
  }),
  k3: look({
    id: "k3",
    brand: "kestrel",
    name: "Confident enterprise",
    primary: "#2B2D6E",
    accent: "#FF6B5B",
    heading: "Fraunces",
    body: "Manrope",
    field: { bg: "#2B2D6E", strong: PAPER, soft: "#FF6B5B", text: PAPER },
    panel: { bg: "#FF6B5B", text: INK, pick: "#2B2D6E" },
    board: "The logo on indigo with a coral arc, portraits in warm light, a presentation, a report cover and an email.",
  }),
};

/** Until a brand appears the page is neutral, in the face nobody chose. */
export const undressed = {
  field: { bg: "#FFFFFF", strong: "#1A1A1A", soft: "#767676", text: "#1A1A1A" },
  panel: { bg: "#E4E4E0", text: "#1A1A1A", pick: "#1A1A1A" },
} satisfies Pick<Look, "field" | "panel">;

const faces: Record<Letters, string> = {
  Fraunces: "var(--face-fraunces), Georgia, serif",
  Manrope: "var(--face-manrope), system-ui, sans-serif",
  Geist: "var(--font-geist-sans), system-ui, sans-serif",
  Lora: "var(--face-lora), Georgia, serif",
  "Geist Mono": "var(--face-geist-mono), ui-monospace, monospace",
};
export const face = (letters: Letters) => faces[letters];
export const ARIAL = "Arial, Helvetica, sans-serif";

/** A headline in Embel's own voice, where no brand is on show. */
export const plain = {
  "--face": "var(--hanken)",
  "--field-strong": "#1A1A1A",
  "--field-soft": "#767672",
} as CSSProperties;

/** The custom properties a section (or tile) wears; landing.module.css draws with them. */
export function wear(id: LookId | null): CSSProperties {
  const { field, panel } = id ? looks[id] : undressed;
  return {
    "--field": field.bg,
    "--field-strong": field.strong,
    "--field-soft": field.soft,
    "--field-text": field.text,
    "--panel": panel.bg,
    "--panel-text": panel.text,
    "--panel-pick": panel.pick,
    "--face": id ? faces[looks[id].heading] : ARIAL,
    "--face-body": id ? faces[looks[id].body] : ARIAL,
  } as CSSProperties;
}
