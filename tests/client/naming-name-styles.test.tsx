// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import {
  assignNameStyles,
  NAME_STYLES,
  NameStyleBanner,
  NameStyleChip,
  nameIsLong,
  nameStyle,
  nameStyleKey,
  nameStylesById,
  nameStyleVars,
} from "@/components/naming/name-style";

// next/font only runs inside the Next.js compiler; here the typefaces module stands in with plain class names.
const fontsLoaded = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/components/naming/name-fonts", () => {
  fontsLoaded.count++;
  return { nameFontClasses: "name-font-a name-font-b" };
});

function luminance(hex: string) {
  const value = parseInt(hex.slice(1), 16);
  const channel = (byte: number) => {
    const c = byte / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(value >> 16) + 0.7152 * channel((value >> 8) & 255) + 0.0722 * channel(value & 255);
}
function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
function hueAndSaturation(hex: string) {
  const value = parseInt(hex.slice(1), 16);
  const [r, g, b] = [value >> 16, (value >> 8) & 255, value & 255].map((byte) => byte / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    delta = max - min;
  const lightness = (max + min) / 2;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  const hue =
    delta === 0
      ? 0
      : max === r
        ? 60 * (((g - b) / delta + 6) % 6)
        : max === g
          ? 60 * ((b - r) / delta + 2)
          : 60 * ((r - g) / delta + 4);
  return { hue, saturation };
}
// A small seeded generator, so the lists below are the same on every run.
function names(count: number, seed: number) {
  let state = seed;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const syllables = ["ka", "lo", "mi", "ren", "sol", "tar", "vel", "zu", "or", "an", "bri", "qu"];
  return Array.from({ length: count }, () =>
    Array.from({ length: 2 + (next() % 3) }, () => syllables[next() % syllables.length]).join(""),
  );
}

it("has twelve distinct typefaces, each colour pair at 4.5:1 or more and none of them magenta", () => {
  expect(NAME_STYLES).toHaveLength(12);
  expect(new Set(NAME_STYLES.map((style) => style.key)).size).toBe(12);
  expect(new Set(NAME_STYLES.map((style) => style.font.split(",")[0])).size).toBe(12);
  for (const style of NAME_STYLES) {
    expect(contrast(style.background, style.color), style.key).toBeGreaterThanOrEqual(4.5);
    for (const colour of [style.background, style.color]) {
      const { hue, saturation } = hueAndSaturation(colour);
      expect(saturation > 0.15 && hue >= 285 && hue <= 335, `${style.key} ${colour}`).toBe(false);
    }
  }
});

it("declares every typeface once, self-hosted without preloading, with only the face its style uses", () => {
  const source = readFileSync(join(process.cwd(), "src/components/naming/name-fonts.ts"), "utf8");
  for (const style of NAME_STYLES) {
    const variable = `--name-font-${style.key}`;
    expect(style.font.startsWith(`var(${variable}, `), style.key).toBe(true);
    expect(source.split(`variable: "${variable}"`)).toHaveLength(2);
  }
  expect(source.match(/^ {2}preload: false,$/gm)).toHaveLength(12);
  expect(source.match(/^ {2}display: "swap",$/gm)).toHaveLength(12);
  expect(source.match(/^ {2}subsets: \["latin", "latin-ext"\],$/gm)).toHaveLength(12);
  expect(source).toContain('from "next/font/google"');
});

it("gives the same name the same style, whatever its capitals, spaces or hyphens", () => {
  expect(nameStyleKey("Kestrel Analytics")).toBe(nameStyleKey("Kestrel Analytics"));
  expect(nameStyleKey("kestrel-analytics")).toBe(nameStyleKey("Kestrel Analytics"));
  expect(nameStyleKey("KESTREL ANALYTICS")).toBe(nameStyleKey("Kestrel Analytics"));
  // Spread over all twelve styles, not bunched on a few.
  const used = new Set(names(300, 7).map(nameStyleKey));
  expect(used.size).toBe(12);
});

it("keeps neighbouring names apart, keeps names' styles as more are added, and stays the same on every run", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const list = names(120, seed);
    const keys = assignNameStyles(list);
    expect(assignNameStyles(list)).toEqual(keys);
    // No two names within three places of each other share a style: neighbours in a row, and above in 2 or 3 columns.
    for (let index = 1; index < keys.length; index++)
      for (let back = 1; back <= Math.min(3, index); back++)
        expect(keys[index], `${seed}: ${list[index - back]} / ${list[index]}`).not.toBe(keys[index - back]);
    // A name keeps its own style unless one of the three before it has it.
    keys.forEach((key, index) => {
      if (!keys.slice(Math.max(0, index - 3), index).includes(nameStyleKey(list[index]!)))
        expect(key).toBe(nameStyleKey(list[index]!));
    });
    // Most names show their own style.
    expect(keys.filter((key, index) => key === nameStyleKey(list[index]!)).length).toBeGreaterThan(70);
    // More names after the first 40 leave those 40 as they were.
    expect(assignNameStyles(list.slice(0, 40))).toEqual(keys.slice(0, 40));
  }
  const entries = ["Waypoint", "Roadmark", "Hawkline"].map((value, index) => ({
    candidate: { id: `id-${index}`, value },
  }));
  expect([...nameStylesById(entries).entries()]).toEqual(
    entries.map((entry, index) => [entry.candidate.id, assignNameStyles(["Waypoint", "Roadmark", "Hawkline"])[index]]),
  );
});

it("falls back to the name's own style for an unknown key, and sizes the type so the longest word fits", () => {
  expect(nameStyle("not-a-style", "Roadmark").key).toBe(nameStyleKey("Roadmark"));
  expect(nameStyle(null, "Roadmark").key).toBe(nameStyleKey("Roadmark"));
  expect(nameStyle("gloock", "Roadmark").key).toBe("gloock");
  const archivo = nameStyle("archivo", "Axle and Ember");
  const tile = nameStyleVars(archivo, "Axle and Ember", "tile") as Record<string, string>;
  // Capped in px and by the tile's width, and by what keeps the widest word ("EMBER", in capitals) on one line.
  const size = /^min\(21px, 9\.5cqw, calc\(\(100cqw - 32px\) \/ ([0-9.]+)\)\)$/u.exec(tile["--name-size"]!);
  expect(size).not.toBeNull();
  // EMBER at this style's capital width with its tracking: about 4.8 ems, never less.
  expect(Number(size![1])).toBeGreaterThan(4.6);
  expect(Number(size![1])).toBeLessThan(5.4);
  expect(tile["--name-stretch"]).toBe("125%");
  expect(tile["--name-case"]).toBe("uppercase");
  // Wide letters count for more than narrow ones, so a word of m's gets smaller type than a word of i's.
  const width = (name: string) =>
    Number(
      /\/ ([0-9.]+)\)\)$/u.exec(
        (nameStyleVars(nameStyle("gloock", name), name, "tile") as Record<string, string>)["--name-size"]!,
      )![1],
    );
  expect(width("Mmmmmmmmmm")).toBeGreaterThan(width("Iiiiiiiiii") * 2);
  // Every letter of a monospace typeface counts the same.
  const mono = (name: string) =>
    (nameStyleVars(nameStyle("jetbrains-mono", name), name, "tile") as Record<string, string>)["--name-size"];
  expect(mono("mmmm")).toBe(mono("iiii"));
  const banner = nameStyleVars(archivo, "Axle and Ember", "banner") as Record<string, string>;
  expect(banner["--name-size"]).toMatch(/^min\(22px, calc\(\(100cqw - 48px\)/u);
  expect((nameStyleVars(archivo, "Axle and Ember", "chip") as Record<string, string>)["--name-size"]).toBe("11px");
});

it("stops shrinking a name that cannot fit at a readable size, and marks it so a word may break", () => {
  const archivo = nameStyle("archivo", "Axle and Ember");
  const compound = "Donaudampfschifffahrtsgesellschaftskapitänsbäckerei";
  const sentence = "The Great Northern and Southern Counties Artisan Sourdough Company";
  // Ordinary names are not long, whatever their style.
  for (const name of ["Jo", "Axle and Ember", "Northloaf Bakery", "Kowalczyk & Sons"])
    for (const style of NAME_STYLES) expect(nameIsLong(style, name), `${name} in ${style.key}`).toBe(false);
  // One very long word, or a sentence of a name, is: shrunk to fit, its type reached 3 px on a phone.
  for (const name of [compound, sentence])
    for (const style of NAME_STYLES) expect(nameIsLong(style, name), `${name} in ${style.key}`).toBe(true);
  const tile = (nameStyleVars(archivo, compound, "tile") as Record<string, string>)["--name-size"]!;
  expect(tile).toMatch(/^max\(11px, 4\.5cqw, min\(/u);
  const banner = (nameStyleVars(archivo, compound, "banner") as Record<string, string>)["--name-size"]!;
  expect(banner).toMatch(/^max\(14px, 4\.5cqw, min\(/u);
  // The styles follow the mark: a word may break only on a long name, and a tile shows its first three lines.
  const css = readFileSync(join(process.cwd(), "src/components/naming/name-style.module.css"), "utf8");
  expect(css).toMatch(/\[data-name-long\] \.word \{\s*overflow-wrap: anywhere;/u);
  expect(css).toMatch(/\.tile\[data-name-long\] \.word \{[^}]*-webkit-line-clamp: 3;/u);
});

it("draws a chip and a banner in the name's style and loads the typefaces only once a name is shown", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  document.body.append(host);
  try {
    expect(fontsLoaded.count).toBe(0);
    await act(async () =>
      root.render(
        createElement(
          "div",
          null,
          createElement(NameStyleChip, { name: "Kestrel Analytics", styleKey: "outfit", className: "placed" }),
          createElement(NameStyleChip, { name: "Roadmark" }),
          createElement(NameStyleBanner, { name: "Kestrel Analytics", styleKey: "outfit" }),
        ),
      ),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fontsLoaded.count).toBe(1);
    const [chip, fallback] = [...host.querySelectorAll<HTMLElement>("span[data-name-style]")];
    expect(chip!.textContent).toBe("Kestrel Analytics");
    expect(chip!.dataset.nameStyle).toBe("outfit");
    expect(chip!.getAttribute("translate")).toBe("no");
    expect(chip!.className).toContain("placed");
    expect(chip!.className).toContain("name-font-a name-font-b");
    expect(chip!.style.getPropertyValue("--name-bg")).toBe("#FFFFFF");
    expect(fallback!.dataset.nameStyle).toBe(nameStyleKey("Roadmark"));
    const banner = host.querySelector<HTMLElement>("div[data-name-style]")!;
    expect(banner.getAttribute("aria-hidden")).toBe("true");
    expect(banner.dataset.nameStyle).toBe("outfit");
    expect(banner.textContent).toBe("Kestrel Analytics");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
