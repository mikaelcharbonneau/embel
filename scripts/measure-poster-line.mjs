// Measures a headline line for the Posters landing page (docs/landing-posters.md), with the app running locally:
//   node scripts/measure-poster-line.mjs "BRING AN IDEA." 62          how wide it is at letter width 62
//   node scripts/measure-poster-line.mjs "PARACHUTE." --ink 6.41      the letter width that makes it 6.41 em wide
import { chromium } from "@playwright/test";
import sharp from "sharp";

const [text, second, third] = process.argv.slice(2);
const wanted = second === "--ink" ? Number(third) : null;
const url = process.env.POSTERS_URL ?? "http://127.0.0.1:3105/landing/posters";
const size = 400;
const margin = 200;

if (!text || !Number.isFinite(wanted ?? Number(second))) {
  console.error('Usage: node scripts/measure-poster-line.mjs "TEXT" <width 62-125 | --ink em>');
  process.exit(1);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 4000, height: 800 } });
  await page.goto(url);
  // The line alone on white, in the page's own typeface and spacing.
  await page.evaluate(
    ({ text, size, margin }) => {
      const family = getComputedStyle(document.querySelector("main")).fontFamily;
      const line = document.createElement("span");
      line.id = "line";
      line.textContent = text.toUpperCase();
      line.style.cssText = `position:fixed;z-index:99;inset:0;padding:${margin}px;background:#fff;color:#000;white-space:pre;font:900 ${size}px/1 ${family};letter-spacing:-0.02em`;
      document.body.append(line);
      return document.fonts.ready.then(() => undefined);
    },
    { text, size, margin },
  );

  const measure = async (width) => {
    await page.evaluate((value) => (document.getElementById("line").style.fontStretch = `${value}%`), width);
    const picture = await page.screenshot({ animations: "disabled" });
    const { info } = await sharp(picture)
      .flatten({ background: "#fff" })
      .trim({ background: "#fff", threshold: 60 })
      .toBuffer({ resolveWithObject: true });
    return { ink: info.width / size, left: (-info.trimOffsetLeft - margin) / size };
  };

  let width = Number(second);
  if (wanted !== null) {
    let [low, high] = [62, 125];
    for (let step = 0; step < 10; step += 1) {
      width = (low + high) / 2;
      if ((await measure(width)).ink < wanted) low = width;
      else high = width;
    }
    width = Math.round(width * 10) / 10;
  }
  const { ink, left } = await measure(width);
  console.log(`width ${width}, ink ${ink.toFixed(3)}, left ${left.toFixed(3)}`);
} finally {
  await browser.close();
}
