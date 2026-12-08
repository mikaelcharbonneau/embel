#!/usr/bin/env node
// Writes src/domain/brand-board-font-coverage.json from public/fonts/brand/provenance.json.
// The browser checks a brand name against each font's character coverage, so it needs the
// ranges but none of the provenance record (sources, licenses, axes). Each font's ranges are
// one string: "gap.length" pairs in base 36, where gap counts from the previous range's end
// and ".length" is left out for a single character. tests/domain/brand-board-fonts.test.ts
// checks that this file decodes to exactly the provenance ranges.
import { readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const provenance = JSON.parse(await readFile(new URL("public/fonts/brand/provenance.json", root), "utf8"));

function encode(ranges) {
  let previous = 0;
  return ranges
    .map(([start, end]) => {
      const gap = (start - previous).toString(36);
      previous = end;
      return end === start ? gap : `${gap}.${(end - start).toString(36)}`;
    })
    .join(",");
}

const coverage = Object.fromEntries(
  provenance.files.map((font) => [font.id, { byteLength: font.byteLength, ranges: encode(font.characterRanges) }]),
);
await writeFile(new URL("src/domain/brand-board-font-coverage.json", root), JSON.stringify(coverage) + "\n");
