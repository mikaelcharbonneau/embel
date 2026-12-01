import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lucideIcons } from "@/components/ui/icon";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** Every stylesheet of the app, as paths from the repository root. */
const appStylesheets = () =>
  (readdirSync(new URL("../../src", import.meta.url), { recursive: true }) as string[])
    .map((path) => `src/${path.replaceAll("\\", "/")}`)
    .filter((path) => path.endsWith(".css"))
    .sort();

/** Removes the font stacks, the one part of tokens.css the app adapts (next/font supplies the files). */
const withoutFonts = (css: string) =>
  css
    .split("\n")
    .filter(
      (line) => !line.startsWith("@font-face") && !/^\s*--font-(sans|display):/u.test(line) && !line.startsWith("/*"),
    )
    .filter((line) => !/^\s+(Only the font stacks|which sets --font)/u.test(line))
    .join("\n");

describe("the app's copy of the Embel Design System", () => {
  it("uses the published component layer unchanged", () => {
    expect(read("src/styles/embel/components.css")).toBe(read("design-assets/design-system/components/bundle.css"));
  });

  it("uses the published tokens, with only the font stacks pointed at next/font", () => {
    expect(withoutFonts(read("src/styles/embel/tokens.css"))).toBe(
      withoutFonts(read("design-assets/design-system/tokens.css")),
    );
    const tokens = read("src/styles/embel/tokens.css");
    expect(tokens).toContain("--font-sans: var(--font-geist-sans),");
    expect(tokens).toContain("--font-display: var(--font-instrument-sans),");
  });

  it("offers exactly the icons the component layer draws", () => {
    const drawn = [...read("src/styles/embel/components.css").matchAll(/\.e-icon\[data-icon="([a-z0-9-]+)"\]/gu)].map(
      (m) => m[1],
    );
    expect([...lucideIcons].sort()).toEqual([...new Set(drawn)].sort());
  });
});

// The look approved on December 1, 2026: sharper corners, no pills, flat depth, no press scale and nothing above
// the page (design-assets/design-system/changelog.md). Source contracts; jsdom draws nothing.
describe("the sharp, flat look", () => {
  const tokens = read("src/styles/embel/tokens.css");
  const system = read("src/styles/embel/components.css");
  /** The declarations of the rule in the component layer that starts a line with this selector. */
  const rule = (selector: string) => {
    const start = system.indexOf(`\n${selector} {`);
    expect(start, selector).toBeGreaterThan(-1);
    return system.slice(start, system.indexOf("}", start));
  };

  it("sets the approved radius, shadow, press and navigation values", () => {
    for (const declaration of [
      "--radius-inset: 3px;",
      "--radius-small: 6px;",
      "--radius-control: 6px;",
      "--radius-card: 8px;",
      "--radius-panel: 8px;",
      "--radius-round: 999px;",
      "--shadow-raised: none;",
      "--shadow-overlay: 0 4px 12px -2px rgb(25 25 25 / 0.12);",
      "--shadow-modal: 0 8px 24px -4px rgb(25 25 25 / 0.16);",
      "--press-scale: 1;",
      "--nav-height: 0px;",
      "--nav-offset: 0px;",
    ])
      expect(tokens, declaration).toContain(declaration);
    // Deprecated: an alias of the control radius, so a leftover use is square, never a pill.
    expect(tokens).toContain("--radius-pill: 6px;");
  });

  it("draws no pill in the component layer: controls take the control radius, circles the round one", () => {
    expect(system).not.toContain("--radius-pill");
    for (const control of [
      ".e-button",
      ".e-icon-button",
      ".e-chip",
      ".e-badge",
      ".e-counter",
      ".e-segmented",
      ".e-composer",
    ])
      expect(rule(control), control).toContain("border-radius: var(--radius-control);");
    expect(rule(".e-segmented__item")).toContain("border-radius: calc(var(--radius-control) - 2px);");
    for (const circle of [
      ".e-avatar",
      ".e-turn__avatar",
      '.e-box[type="radio"]',
      ".e-switch",
      ".e-range input::-webkit-slider-thumb",
      ".e-spinner",
      ".e-progress__track",
      ".e-skeleton--circle",
    ])
      expect(rule(circle), circle).toContain("border-radius: var(--radius-round);");
  });

  it("gives a border to what the raised shadow used to lift, and a shadow only to what sits on top", () => {
    expect(rule(".e-composer")).toContain("border: 1px solid var(--color-border-control);");
    expect(rule(".e-section-bar")).toContain("border: 1px solid var(--color-border);");
    expect(rule(".e-section-bar")).not.toContain("box-shadow");
    expect(rule(".e-dialog")).toContain("border: 1px solid var(--color-border);");
    expect(rule(".e-dialog")).toContain("box-shadow: var(--shadow-modal);");
    expect(rule(".e-menu")).toContain("box-shadow: var(--shadow-overlay);");
    expect(rule(".e-toast")).toContain("box-shadow: var(--shadow-overlay);");
    expect(rule(".e-composer--floating")).toContain("box-shadow: var(--shadow-overlay);");
  });

  it("never lists the raised shadow beside another shadow", () => {
    // It is `none` now, and `none` cannot be one item of a shadow list: the whole declaration would be dropped.
    for (const path of appStylesheets()) {
      const lists = read(path).match(/box-shadow:[^;{}]*,[^;{}]*/gu) ?? [];
      expect(
        lists.filter((value) => /var\(--shadow-(?:raised|none)\)/u.test(value)),
        path,
      ).toEqual([]);
    }
  });

  it("adds no new use of the deprecated pill radius", () => {
    // Stylesheets that still had pill-radius rules when the look changed. The alias keeps them square meanwhile.
    // Take a file off this list once it is clean; never add one.
    const leftovers = [
      "src/components/inspiration/inspiration.css",
      "src/components/journey/journey.module.css",
      "src/components/logo-creation/logo-creation.module.css",
      "src/components/logo-creation/logo-download-controls.module.css",
      "src/components/workspace/floating-composer.module.css",
      "src/styles/conversation.css",
      "src/styles/journey-conversation.css",
    ];
    const using = appStylesheets().filter((path) => read(path).includes("var(--radius-pill)"));
    expect(using.filter((path) => !leftovers.includes(path))).toEqual([]);
  });
});
