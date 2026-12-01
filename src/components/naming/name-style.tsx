"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import styles from "./name-style.module.css";

/**
 * Name styles: each proposed name is shown in a typeface and a colour pair of its own, so names are easy to tell
 * apart and to compare. Type and colour only, never a symbol: the logo is drawn later, in the Logo step. A style is
 * worked out from the name itself, in the browser; nothing about it is saved.
 */
export type NameStyle = {
  key: string;
  /** The typeface (its variable comes from name-fonts.ts) and what stands in until that file has loaded. */
  font: string;
  weight: number;
  italic?: boolean;
  /** Width of a variable typeface, as a percentage. */
  stretch?: string;
  tracking: string;
  transform?: "uppercase" | "lowercase";
  /** The colour pair. Every pair has a contrast of at least 4.5:1 (checked in tests). */
  background: string;
  color: string;
  /** How large this typeface is set beside the others, so all twelve look about the same size. */
  scale: number;
  /**
   * A wide letter's width in ems in this style, tracking included (measured from the typeface: the 85th percentile
   * of its lowercase letters, or of its capitals for a style set in capitals). It keeps a long word inside its tile.
   */
  advance: number;
};

const sans = "ui-sans-serif, system-ui, sans-serif",
  serif = "ui-serif, Georgia, serif",
  mono = "ui-monospace, Menlo, Consolas, monospace";

export const NAME_STYLES = [
  {
    key: "syne",
    font: `var(--name-font-syne, "Syne"), ${sans}`,
    weight: 700,
    tracking: "-0.02em",
    background: "#10202E",
    color: "#F2E9D8",
    scale: 1,
    advance: 0.74,
  },
  {
    key: "instrument-serif",
    font: `var(--name-font-instrument-serif, "Instrument Serif"), ${serif}`,
    weight: 400,
    italic: true,
    tracking: "-0.01em",
    background: "#EFE7D6",
    color: "#1D1B16",
    scale: 1.22,
    advance: 0.49,
  },
  {
    key: "unbounded",
    font: `var(--name-font-unbounded, "Unbounded"), ${sans}`,
    weight: 600,
    tracking: "-0.02em",
    transform: "lowercase",
    background: "#171717",
    color: "#F2A541",
    scale: 0.76,
    advance: 0.79,
  },
  {
    key: "space-grotesk",
    font: `var(--name-font-space-grotesk, "Space Grotesk"), ${sans}`,
    weight: 700,
    tracking: "-0.04em",
    background: "#E3EAF0",
    color: "#17324D",
    scale: 1,
    advance: 0.61,
  },
  {
    key: "fraunces",
    font: `var(--name-font-fraunces, "Fraunces"), ${serif}`,
    weight: 600,
    tracking: "-0.02em",
    background: "#2F3B2E",
    color: "#E8E3C9",
    scale: 1.05,
    advance: 0.62,
  },
  {
    key: "archivo",
    font: `var(--name-font-archivo, "Archivo"), ${sans}`,
    weight: 800,
    stretch: "125%",
    tracking: "0.01em",
    transform: "uppercase",
    background: "#F4D35E",
    color: "#1B1B1B",
    scale: 0.7,
    advance: 1.03,
  },
  {
    key: "jetbrains-mono",
    font: `var(--name-font-jetbrains-mono, "JetBrains Mono"), ${mono}`,
    weight: 500,
    tracking: "-0.04em",
    transform: "lowercase",
    background: "#F5F5F0",
    color: "#2B2D6E",
    scale: 0.84,
    advance: 0.57,
  },
  {
    key: "bricolage-grotesque",
    font: `var(--name-font-bricolage-grotesque, "Bricolage Grotesque"), ${sans}`,
    weight: 700,
    tracking: "-0.03em",
    background: "#BC4219",
    color: "#FFF4E6",
    scale: 1.05,
    advance: 0.62,
  },
  {
    key: "young-serif",
    font: `var(--name-font-young-serif, "Young Serif"), ${serif}`,
    weight: 400,
    tracking: "-0.01em",
    background: "#3A2A24",
    color: "#F1DCC9",
    scale: 1,
    advance: 0.66,
  },
  {
    key: "outfit",
    font: `var(--name-font-outfit, "Outfit"), ${sans}`,
    weight: 300,
    tracking: "0.18em",
    transform: "uppercase",
    background: "#FFFFFF",
    color: "#191919",
    scale: 0.7,
    advance: 0.96,
  },
  {
    key: "red-hat-display",
    font: `var(--name-font-red-hat-display, "Red Hat Display"), ${sans}`,
    weight: 900,
    tracking: "-0.03em",
    background: "#0E4D45",
    color: "#F6F1E7",
    scale: 1,
    advance: 0.63,
  },
  {
    key: "gloock",
    font: `var(--name-font-gloock, "Gloock"), ${serif}`,
    weight: 400,
    tracking: "-0.01em",
    background: "#E7DCCB",
    color: "#6B2D1F",
    scale: 1.1,
    advance: 0.62,
  },
] as const satisfies readonly NameStyle[];

export type NameStyleKey = (typeof NAME_STYLES)[number]["key"];
const COUNT = NAME_STYLES.length;

/** Spelling differences that do not make a different name (capitals, spaces, hyphens) do not change its style. */
function seedOf(name: string) {
  return (
    name
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "") || name
  );
}
/** A small, stable hash (FNV-1a with a final mix), so close spellings still land far apart. */
function hashOf(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/**
 * The style a name has by itself. It comes from the name, not from where the name is saved, so the same name looks
 * the same everywhere (in the names, in its details, in the conversation), on every device and after a reload.
 */
export function nameStyleKey(name: string): NameStyleKey {
  return NAME_STYLES[hashOf(seedOf(name)) % COUNT]!.key;
}

/**
 * The styles of a list of names, in the order they are shown. Each name keeps its own style unless the name just
 * before it already has that style; it then takes another one, still decided by the name. Names already in the
 * list keep their style when more names are added after them.
 */
export function assignNameStyles(names: readonly string[]): NameStyleKey[] {
  let previous = -1;
  return names.map((name) => {
    const hash = hashOf(seedOf(name));
    let index = hash % COUNT;
    if (index === previous) index = (index + 1 + ((hash >>> 8) % (COUNT - 1))) % COUNT;
    previous = index;
    return NAME_STYLES[index]!.key;
  });
}

/** `assignNameStyles` for saved names, by candidate id: what the names, a name's details and its chip share. */
export function nameStylesById(
  entries: readonly { candidate: { id: string; value: string } }[],
): ReadonlyMap<string, NameStyleKey> {
  const keys = assignNameStyles(entries.map((entry) => entry.candidate.value));
  return new Map(entries.map((entry, index) => [entry.candidate.id, keys[index]!]));
}

const byKey = new Map<string, NameStyle>(NAME_STYLES.map((style) => [style.key, style]));
/** The style with this key, or the name's own style when the key is missing or unknown. */
export function nameStyle(key: string | null | undefined, name: string): NameStyle {
  return (key && byKey.get(key)) || byKey.get(nameStyleKey(name))!;
}

const letters = (text: string) => [...text].length;
/** Type sizes in px before a style's scale: shorter names are set larger, as in the approved design. */
function tileSize(name: string, longest: number) {
  const length = Math.max(longest, letters(name) * 0.62);
  if (length <= 6) return 38;
  if (length <= 8) return 34;
  if (length <= 10) return 30;
  if (length <= 12) return 26;
  if (length <= 30) return 22;
  return length <= 45 ? 17 : 13;
}

/**
 * The custom properties that draw `name` in `style` on a tile, on the banner of its details, or on a chip. Tiles and
 * banners are size containers: the type shrinks with them, and to whatever keeps the longest word on one line, so a
 * name wraps only between words and never overflows.
 */
export function nameStyleVars(style: NameStyle, name: string, surface: "tile" | "banner" | "chip"): CSSProperties {
  const longest = Math.max(1, ...name.trim().split(/\s+/u).map(letters));
  const fit = (padding: number) => `calc((100cqw - ${padding}px) / ${(longest * style.advance).toFixed(2)})`;
  const tile = Math.round(tileSize(name, longest) * style.scale);
  const size =
    surface === "tile"
      ? `min(${tile}px, ${(tile / 2.2).toFixed(1)}cqw, ${fit(32)})`
      : surface === "banner"
        ? `min(${Math.round(32 * style.scale)}px, ${fit(48)})`
        : `${Math.round(15 * style.scale)}px`;
  return {
    "--name-bg": style.background,
    "--name-fg": style.color,
    "--name-font": style.font,
    "--name-weight": style.weight,
    "--name-slant": style.italic ? "italic" : "normal",
    "--name-stretch": style.stretch ?? "normal",
    "--name-tracking": style.tracking,
    "--name-case": style.transform ?? "none",
    "--name-size": size,
  } as CSSProperties;
}

// The typefaces load on demand, the first time a name is shown in its style (name-fonts.ts says how).
let fontClasses = "";
let fontsRequested = false;
const fontListeners = new Set<() => void>();
function subscribeToNameFonts(listener: () => void) {
  fontListeners.add(listener);
  if (!fontsRequested) {
    fontsRequested = true;
    import("./name-fonts").then(
      (fonts) => {
        fontClasses = fonts.nameFontClasses;
        for (const notify of fontListeners) notify();
      },
      // Without the typefaces the names still show, in the fonts each style falls back to; the next names shown
      // ask again.
      () => {
        fontsRequested = false;
      },
    );
  }
  return () => {
    fontListeners.delete(listener);
  };
}
const currentFontClasses = () => fontClasses;
const noFontClasses = () => "";
/**
 * The classes that make the name typefaces available to the element that carries them (and everything inside it).
 * The typefaces are fetched the first time something asks, so pages that show no names never load them.
 */
export function useNameFontClasses(): string {
  return useSyncExternalStore(subscribeToNameFonts, currentFontClasses, noFontClasses);
}

const classes = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

/**
 * A name in its preview style, as a compact chip: for the places in the conversation that show the chosen name.
 *
 * Props:
 * - `name`: the name as written.
 * - `styleKey`: the style the names gave this name, as reported by `InlineNamingConversation.onNameChoice`
 *   (`choice.styleKey`). Pass it wherever it is known, so the chip matches the name's tile exactly. Without it (or
 *   with a value that is not a style key) the chip uses the style the name has by itself (`nameStyleKey(name)`),
 *   which is the tile's style too unless the tile before it in the names had that same style.
 * - `className`: extra classes for placement (margins, alignment). Size and colours come from the style.
 *
 * It renders one inline `span` with `translate="no"` and `data-name-style` (the style key). It is plain text, not a
 * control: put it inside a button or link where it should act. It never wraps: a name too long for its place ends
 * with an ellipsis, and the full name stays in its text for assistive technology.
 */
export function NameStyleChip({
  name,
  styleKey,
  className,
}: {
  name: string;
  styleKey?: string | null;
  className?: string;
}) {
  const fonts = useNameFontClasses();
  const style = nameStyle(styleKey, name);
  return (
    <span
      className={classes(styles.surface, styles.chip, fonts, className)}
      style={nameStyleVars(style, name, "chip")}
      data-name-style={style.key}
      translate="no"
    >
      {name}
    </span>
  );
}

/** A name in its preview style across the top of its details. Decorative: the dialog's title already says the name. */
export function NameStyleBanner({ name, styleKey }: { name: string; styleKey?: string | null }) {
  const fonts = useNameFontClasses();
  const style = nameStyle(styleKey, name);
  return (
    <div
      className={classes(styles.surface, styles.banner, fonts)}
      style={nameStyleVars(style, name, "banner")}
      data-name-style={style.key}
      aria-hidden="true"
    >
      <span className={styles.word} translate="no">
        {name}
      </span>
    </div>
  );
}
