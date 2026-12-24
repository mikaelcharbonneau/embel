import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  clock,
  DAYLIGHT,
  HOURS,
  momentAt,
  sectionAt,
  stopsFor,
  type Measures,
  type SectionId,
} from "@/components/landing/dawn-to-day/day";
import { display } from "@/components/landing/dawn-to-day/scene/colour";
import { buildField, SQUARE_BYTES } from "@/components/landing/dawn-to-day/scene/field";
import { lightAt, linear, type Rgb } from "@/components/landing/dawn-to-day/scene/light";
import { MARK_SQUARES } from "@/components/landing/dawn-to-day/scene/mark";
import { createPace } from "@/components/landing/dawn-to-day/scene/pace";
import { FIRST_WORDS, sentence } from "@/components/landing/dawn-to-day/words";

/** A page with sections of these heights, in windows. */
function measured(window: number, heights: Partial<Record<SectionId, number>> = {}): Measures {
  const tall: Record<SectionId, number> = {
    start: 1,
    questions: 1.4,
    steps: 4.2,
    sunrise: 2.6,
    kit: 2.4,
    brands: 2,
    price: 0.6,
    answers: 0.8,
    begin: 1,
    foot: 0.92,
    ...heights,
  };
  const sections = {} as Measures["sections"];
  let top = 0;
  for (const [id, height] of Object.entries(tall) as [SectionId, number][]) {
    sections[id] = { top, height: height * window };
    top += height * window;
  }
  return { window, end: top - window, sections, startReach: 0.64, beginReach: 0.42, hills: 0.1 };
}

describe("one visit is one morning", () => {
  const pages: [string, Measures][] = [
    ["a desktop window", measured(900)],
    ["a short window", measured(560, { questions: 2.6, steps: 5 })],
    ["a phone", measured(844, { steps: 3.4, kit: 3, brands: 3, answers: 1.2, foot: 0.8 })],
    [
      "a very tall window",
      measured(2400, { questions: 0.5, steps: 0.9, kit: 0.7, brands: 0.6, price: 0.2, answers: 0.3 }),
    ],
  ];

  it.each(pages)("goes from five to noon and never back in %s", (_name, page) => {
    const stops = stopsFor(page);
    expect(momentAt(stops, 0).hour).toBe(5);
    expect(momentAt(stops, page.end).hour).toBe(12);
    let before = 5;
    for (let scroll = 0; scroll <= page.end; scroll += 23) {
      const { hour, eye, horizon } = momentAt(stops, scroll);
      expect(hour).toBeGreaterThanOrEqual(before);
      expect(eye).toBeGreaterThan(0.5);
      expect(horizon).toBeGreaterThan(0.5);
      expect(horizon).toBeLessThanOrEqual(1);
      before = hour;
    }
  });

  it("shows each section at its own time", () => {
    const page = measured(900);
    const stops = stopsFor(page);
    for (const { id, hour } of HOURS) {
      const shown = momentAt(stops, page.sections[id].top).hour;
      expect(shown, id).toBeGreaterThanOrEqual(hour - 0.01);
      const next = HOURS[HOURS.findIndex((entry) => entry.id === id) + 1];
      if (next) expect(shown, id).toBeLessThan(next.hour);
    }
  });

  it("keeps the camera in one place for people who asked for less motion", () => {
    const page = measured(900);
    const stops = stopsFor(page);
    const shots = [0, 0.3, 0.6, 1].map((part) => momentAt(stops, page.end * part, true));
    expect(new Set(shots.map(({ eye, horizon }) => `${eye} ${horizon}`)).size).toBe(1);
    expect(shots.at(-1)!.hour).toBe(12);
  });

  it("has a square of the mark for every hour in the list", () => {
    expect(HOURS).toHaveLength(MARK_SQUARES.length);
    expect(HOURS.map(({ hour }) => sectionAt(hour))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(HOURS.map(({ hour }) => clock(hour))).toEqual([
      "5:00",
      "5:25",
      "5:45",
      "7:30",
      "9:00",
      "10:30",
      "11:15",
      "12:00",
    ]);
  });
});

describe("the light", () => {
  const css = readFileSync("src/components/landing/dawn-to-day/dawn-to-day.module.css", "utf8");
  const inks = (rule: string) => {
    const block = css.slice(css.indexOf(`${rule} {`));
    const ink = (name: string) => linear(new RegExp(`--morning-${name}: (#[0-9a-f]{6})`).exec(block)![1]!);
    return { ink: ink("ink"), soft: ink("soft"), dim: ink("dim") };
  };
  const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const contrast = (a: Rgb, b: Rgb) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
    return (light + 0.05) / (dark + 0.05);
  };
  const hours = (from: number, to: number) => Array.from({ length: 40 }, (_, step) => from + ((to - from) * step) / 39);

  // Between the last step and the line that comes with the sun there are no words to read.
  const night = inks(".page");
  const day = inks('.page[data-light="day"]');
  it.each([
    ["the words before sunrise", night.ink, 5, 6.05, 4.5],
    ["the smaller text before sunrise", night.soft, 5, 6.05, 4.5],
    ["the quiet half of a heading before sunrise", night.dim, 5, 5.85, 3],
    ["the words by day", day.ink, 7, 12, 4.5],
    ["the smaller text by day", day.soft, 7.45, 12, 4.4],
    ["the quiet half of a heading by day", day.dim, 7.45, 12, 3],
  ])("lets %s be read against the sky", (_name, ink, from, to, least) => {
    for (const hour of hours(from, to)) {
      const { top, middle } = lightAt(hour);
      expect(contrast(ink, top), `top of the sky at ${clock(hour)}`).toBeGreaterThanOrEqual(least);
      expect(contrast(ink, middle), `middle of the sky at ${clock(hour)}`).toBeGreaterThanOrEqual(least);
    }
  });

  it("opens the flowers and puts out the lamp once the sun is up", () => {
    expect(lightAt(5)).toMatchObject({ open: 0, lamp: 1, night: 1 });
    expect(lightAt(12)).toMatchObject({ open: 1, lamp: 0, night: 0, stars: 0 });
    expect(lightAt(DAYLIGHT).sunHeight).toBeGreaterThan(0);
    expect(display(lightAt(12).top).map((value) => Math.round(value * 255))).toEqual([0x7b, 0xb9, 0xf0]);
  });
});

describe("the farm", () => {
  it("is planted the same way every time, with nothing out of place", () => {
    const planted = buildField({ spread: 0.3, density: 0.4 });
    const again = buildField({ spread: 0.3, density: 0.4 });
    expect(planted.squareCount).toBeGreaterThan(10_000);
    expect(planted.squares.byteLength).toBe(planted.squareCount * SQUARE_BYTES);
    expect(Buffer.from(planted.squares).equals(Buffer.from(again.squares))).toBe(true);
    const numbers = new Float32Array(planted.squares);
    const perSquare = SQUARE_BYTES / 4;
    for (let square = 0; square < planted.squareCount; square += 7)
      for (let axis = 0; axis < 3; axis++) expect(Number.isFinite(numbers[square * perSquare + axis])).toBe(true);
  });
});

describe("a computer that can't keep up", () => {
  const run = (times: number[]) => {
    const pace = createPace();
    return times.map((time) => pace(time)).filter((verdict) => verdict !== "fine");
  };

  it("gets the full picture at an ordinary pace, also with a hiccup or a battery saver", () => {
    expect(run(Array(60).fill(16.7))).toEqual([]);
    expect(run(Array(60).fill(33.4))).toEqual([]);
    expect(run([...Array(20).fill(16.7), 900, ...Array(20).fill(16.7)])).toEqual([]);
  });

  it("gets a coarser picture, and a still one when nothing else helps", () => {
    expect(run(Array(24).fill(60))).toEqual(["coarser", "coarser"]);
    expect(run(Array(4).fill(260))).toEqual(["stop"]);
  });
});

describe("the sentence", () => {
  it("reads as one request", () => {
    expect(sentence(FIRST_WORDS)).toBe(
      "I'm starting a flower farm for people who buy local. It should feel warm and plain-spoken.",
    );
  });

  it("leaves out what was emptied and tidies what was typed", () => {
    expect(sentence({ what: "  a   tea shop. ", who: "", feel: "" })).toBe("I'm starting a tea shop.");
    expect(sentence({ what: "", who: "night owls!", feel: "calm" })).toBe(
      "I'm starting something for night owls. It should feel calm.",
    );
    expect(sentence({ what: " ", who: "", feel: "" })).toBe("");
  });
});
