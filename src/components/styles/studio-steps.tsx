"use client";

import { Button, IconButton } from "@/components/ui/button";
import { InlineMessage } from "@/components/ui/message";
import {
  rulesByHeading,
  STYLE_RULE_HEADINGS,
  STYLE_RULE_MAX_LENGTH,
  STYLE_RULES_PER_HEADING_MAX,
  type StylePaletteColour,
  type StyleRule,
  type StyleRuleHeading,
} from "@/domain/custom-styles";
import styles from "./studio.module.css";

const HEADING_LABELS: Record<StyleRuleHeading, string> = {
  logo: "Logo",
  type: "Type",
  colour: "Colour",
  layout: "Layout",
  imagery: "Imagery",
};
const LEVEL_LABELS = { must: "MUST", should: "SHOULD", never: "NEVER" } as const;

/** The Rules step: the palette, the five rule cards and the style prompt written from them. */
export function StudioRules({
  name,
  palette,
  rules,
  prompt,
  onCycle,
  onEdit,
  onRemove,
  onAdd,
  onRebuild,
}: {
  name: string;
  palette: readonly StylePaletteColour[];
  rules: readonly StyleRule[];
  prompt: string;
  onCycle: (id: string) => void;
  onEdit: (id: string, text: string) => void;
  onRemove: (id: string) => void;
  onAdd: (heading: StyleRuleHeading) => void;
  onRebuild: () => void;
}) {
  const grouped = rulesByHeading(rules);
  return (
    <div className={styles.stepScroll}>
      <div className={styles.stepBody}>
        <header className={styles.stepHeader}>
          <div>
            <h2 className={styles.stepTitle}>{name}</h2>
            <p className={styles.muted}>
              MUST makes the style, SHOULD is typical, NEVER breaks it. Press a label to change it.
            </p>
          </div>
          <Button size="sm" icon="refresh-cw" onClick={onRebuild}>
            Rebuild from moodboard
          </Button>
        </header>
        <InlineMessage live={false}>
          These are example rules: reading your images isn’t connected yet, so every moodboard gets the same ones.
        </InlineMessage>
        <section className={styles.panel} aria-labelledby="style-palette">
          <h3 id="style-palette" className={styles.panelTitle}>
            Palette
          </h3>
          <ul className={styles.palette}>
            {palette.map((colour) => (
              <li key={colour.hex}>
                <span className={styles.paletteSwatch} style={{ background: colour.hex }} />
                {colour.name && <span className={styles.paletteName}>{colour.name}</span>}
                <span className={styles.paletteHex}>{colour.hex}</span>
              </li>
            ))}
          </ul>
        </section>
        {STYLE_RULE_HEADINGS.map((heading) => {
          const list = grouped[heading];
          const label = HEADING_LABELS[heading];
          return (
            <section key={heading} className={styles.panel} aria-labelledby={`style-rules-${heading}`}>
              <div className={styles.ruleHead}>
                <h3 id={`style-rules-${heading}`} className={styles.panelTitle}>
                  {label}
                </h3>
                {list.some((rule) => rule.inferred) && (
                  <span className="e-badge" title="Guessed from pictures without a logo or lettering">
                    Inferred
                  </span>
                )}
              </div>
              <ul className={styles.rules}>
                {list.map((rule, index) => (
                  <li key={rule.id} className={styles.rule}>
                    <button
                      type="button"
                      className={styles.level}
                      data-level={rule.level}
                      aria-label={`${LEVEL_LABELS[rule.level]}, change level`}
                      onClick={() => onCycle(rule.id)}
                    >
                      {LEVEL_LABELS[rule.level]}
                    </button>
                    <input
                      className={styles.ruleText}
                      value={rule.text}
                      maxLength={STYLE_RULE_MAX_LENGTH}
                      aria-label={`${label} rule ${index + 1}`}
                      placeholder="Describe a rule"
                      onChange={(event) => onEdit(rule.id, event.target.value)}
                    />
                    <IconButton
                      icon="x"
                      label="Remove rule"
                      size="sm"
                      tooltip={false}
                      onClick={() => onRemove(rule.id)}
                    />
                  </li>
                ))}
              </ul>
              {list.length < STYLE_RULES_PER_HEADING_MAX && (
                <Button size="sm" variant="quiet" icon="plus" onClick={() => onAdd(heading)}>
                  Add rule
                </Button>
              )}
            </section>
          );
        })}
        <section className={styles.panel} aria-labelledby="style-prompt">
          <div className={styles.ruleHead}>
            <h3 id="style-prompt" className={styles.panelTitle}>
              Style prompt
            </h3>
            <span className={styles.muted}>Written from the rules. It changes as you edit them.</span>
          </div>
          <p className={styles.prompt}>{prompt}</p>
        </section>
      </div>
    </div>
  );
}

type Sample = { caption: string; ratio: string; word: string; layout: "post" | "poster" | "billboard" };
const SAMPLES: Sample[] = [
  { caption: "Social post", ratio: "1 / 1", word: "Morning", layout: "post" },
  { caption: "Poster", ratio: "4 / 5", word: "Open studio", layout: "poster" },
  { caption: "Billboard", ratio: "16 / 9", word: "Made slowly", layout: "billboard" },
];
const WORDS = ["Morning", "Open studio", "Made slowly", "New season", "Welcome", "Soft light"];

/** The Preview step: three sample layouts in the palette. Phase 3 replaces them with generated images. */
export function StudioPreview({
  name,
  palette,
  seed,
  onRegenerate,
  onBack,
}: {
  name: string;
  palette: readonly StylePaletteColour[];
  seed: number;
  onRegenerate: () => void;
  onBack: () => void;
}) {
  const colours = palette.length ? palette.map((colour) => colour.hex) : ["#efe8dc", "#cdbfa6", "#8c6a4a", "#2e2a25"];
  const pick = (index: number) => colours[(index + seed) % colours.length]!;
  return (
    <div className={styles.stepScroll}>
      <div className={styles.stepBody}>
        <header className={styles.stepHeader}>
          <div>
            <h2 className={styles.stepTitle}>Preview</h2>
            <p className={styles.muted}>Three samples drawn with {name}. Samples aren’t saved with the style.</p>
          </div>
          <div className={styles.stepActions}>
            <Button size="sm" icon="refresh-cw" onClick={onRegenerate}>
              Regenerate samples
            </Button>
            <Button size="sm" variant="quiet" onClick={onBack}>
              Back to rules
            </Button>
          </div>
        </header>
        <InlineMessage live={false}>
          These are layout sketches in your palette. Generated sample images come once reading your images is connected.
        </InlineMessage>
        <ul className={styles.samples}>
          {SAMPLES.map((sample, index) => {
            const ground = pick(index * 2);
            const accent = pick(index * 2 + 1);
            const ink = contrastInk(ground);
            return (
              <li key={sample.caption}>
                <figure className={styles.sample}>
                  <div
                    className={styles.sampleArt}
                    data-layout={sample.layout}
                    style={{ aspectRatio: sample.ratio, background: ground, color: ink }}
                    role="img"
                    aria-label={`${sample.caption} sample in ${ground} and ${accent}`}
                  >
                    <span className={styles.sampleShape} style={{ background: accent }} />
                    <span className={styles.sampleWord}>{WORDS[(index + seed) % WORDS.length] ?? sample.word}</span>
                  </div>
                  <figcaption className={styles.muted}>{sample.caption}</figcaption>
                </figure>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** Dark text on light grounds, light text on dark ones. */
function contrastInk(hex: string) {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
  const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return luminance > 0.55 ? "#191919" : "#ffffff";
}
