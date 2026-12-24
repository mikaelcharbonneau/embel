#!/usr/bin/env node
// Prepares the pictures of the landing page at /welcome (public/landing) from real Embel results.
//
//   node design-assets/tools/landing-images.mjs <kitsFolder>
//
// <kitsFolder> holds the example brands' downloads as <brand>/kit/..., made with the app's own code
// (src/features/brand-assets). Everything else comes from design-audit/seed/showcase. No AI request is made.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const showcase = path.join(root, "design-audit/seed/showcase");
const out = path.join(root, "public/landing");
const kits = process.argv[2];
if (!kits) throw new Error("Usage: landing-images.mjs <kitsFolder>");
mkdirSync(out, { recursive: true });

/** AVIF and WebP at each width, named <name>-<width>.<format>. */
async function picture(input, name, widths) {
  for (const width of widths) {
    const sized = sharp(input).resize({ width, withoutEnlargement: true });
    await sized
      .clone()
      .avif({ quality: 58, effort: 7 })
      .toFile(path.join(out, `${name}-${width}.avif`));
    await sized
      .clone()
      .webp({ quality: 80, effort: 6 })
      .toFile(path.join(out, `${name}-${width}.webp`));
  }
}

// The nine creative directions, whole and as generated, with one exception: the business card on Kestrel's first
// board carries an invented phone number, email and web address. They could belong to someone, so they are blurred.
const cardLines = "470,908 612,893 612,913 572,922 582,936 582,947 482,960 470,950";
async function withoutContactLines(file) {
  const mask = await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><polygon points="${cardLines}" fill="#fff"/></svg>`,
    ),
  )
    .blur(1.5)
    .extractChannel("alpha")
    .toBuffer();
  const overlay = await sharp(await sharp(file).removeAlpha().blur(5).toBuffer())
    .joinChannel(mask)
    .png()
    .toBuffer();
  return sharp(file)
    .composite([{ input: overlay }])
    .png()
    .toBuffer();
}
const boards = { kestrel: "k", orchardlane: "o", tidewild: "t" };
for (const [brand, letter] of Object.entries(boards))
  for (const number of [1, 2, 3]) {
    const file = path.join(showcase, brand, `board-${number}.png`);
    const input = brand === "kestrel" && number === 1 ? await withoutContactLines(file) : file;
    await picture(input, `board-${letter}${number}`, [560, 1024]);
  }

// Logos as cut-outs: only their transparency is used (the page colors them), trimmed to the drawing.
const logos = {
  "kestrel-before": "kestrel/logo-771e726ead.png",
  "kestrel-after": "kestrel/refine-1.png",
  "tidewild-chili": "tidewild/logo-3f172ca6c0.png",
  "tidewild-chosen": "tidewild/logo-771e726ead.png",
  "orchard-apple": "orchardlane/logo-3f172ca6c0.png",
  "orchard-chosen": "orchardlane/logo-771e726ead.png",
  "orchard-1": "orchardlane/logo-29765c495e.png",
  "orchard-2": "orchardlane/logo-5ac49439dc.png",
  "orchard-3": "orchardlane/logo-79aff6360a.png",
  "orchard-4": "orchardlane/logo-cefcd00541.png",
};
const sizes = {};
for (const [name, file] of Object.entries(logos)) {
  const { data, info } = await sharp(path.join(showcase, file))
    .ensureAlpha()
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 8 })
    .resize({ width: 900, height: 900, fit: "inside", withoutEnlargement: true })
    .extractChannel("alpha")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const black = Buffer.alloc(info.width * info.height * 4);
  for (let index = 0; index < data.length; index++) black[index * 4 + 3] = data[index];
  await sharp(black, { raw: { width: info.width, height: info.height, channels: 4 } })
    .webp({ quality: 60, alphaQuality: 92, effort: 6 })
    .toFile(path.join(out, `logo-${name}.webp`));
  sizes[name] = [info.width, info.height];
}

// Pieces of two finished downloads, exactly as Embel packs them.
const pieces = [
  ["tidewild", "social/post-portrait.png", "kit-tidewild-portrait", [480, 960]],
  ["tidewild", "social/post-square.png", "kit-tidewild-square", [480, 960]],
  ["tidewild", "social/profile.png", "kit-tidewild-profile", [480, 960]],
  ["tidewild", "social/banner-wide.png", "kit-tidewild-banner", [840, 1500]],
  ["orchardlane", "brand-board.png", "kit-orchard-board", [560, 1120]],
  ["orchardlane", "social/post-square.png", "kit-orchard-square", [480, 960]],
  ["orchardlane", "social/profile.png", "kit-orchard-profile", [480, 960]],
];
for (const [brand, file, name, widths] of pieces) await picture(path.join(kits, brand, "kit", file), name, widths);

console.log(JSON.stringify(sizes, null, 2));
