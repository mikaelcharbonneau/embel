import { describe, expect, it } from "vitest";
import {
  businesses,
  changeIdea,
  firstIdea,
  ideaFor,
  ideaText,
  lookFor,
  optionsFor,
  type IdeaPart,
} from "@/components/landing/idea";
import { INK, lookIds, looks, PAPER, undressed } from "@/components/landing/looks";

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
const SMALL = 4.5;
const LARGE = 3;

describe("the looks the landing page wears", () => {
  it.each(lookIds)("keeps every text of %s readable", (id) => {
    const { field, panel } = looks[id];
    expect(contrast(field.bg, field.text), "small text").toBeGreaterThanOrEqual(SMALL);
    expect(contrast(field.bg, field.strong), "headline").toBeGreaterThanOrEqual(LARGE);
    expect(contrast(field.bg, field.soft), "second tone of the headline").toBeGreaterThanOrEqual(LARGE);
    expect(contrast(panel.bg, panel.text), "small text on the second color").toBeGreaterThanOrEqual(SMALL);
    expect(contrast(panel.bg, panel.pick), "changeable words").toBeGreaterThanOrEqual(LARGE);
  });

  it("keeps the undressed page readable", () => {
    const { field, panel } = undressed;
    expect(contrast(field.bg, field.text)).toBeGreaterThanOrEqual(SMALL);
    expect(contrast(field.bg, field.soft)).toBeGreaterThanOrEqual(SMALL);
    expect(contrast(panel.bg, panel.text)).toBeGreaterThanOrEqual(SMALL);
  });

  it("uses only the colors printed on each board", () => {
    for (const { id, primary, accent, field, panel } of Object.values(looks)) {
      const printed = [primary, accent, PAPER, INK];
      for (const color of [field.bg, field.strong, field.text, panel.bg, panel.text, panel.pick])
        expect(printed, `${id} ${color}`).toContain(color);
    }
  });
});

describe("the sentence on the first screen", () => {
  it("can put on every one of the nine looks", () => {
    const worn = businesses.flatMap((business) =>
      business.feels.map((feel) => lookFor(changeIdea(ideaFor(business.text), "feel", feel.text))),
    );
    expect(new Set(worn)).toEqual(new Set(lookIds));
  });

  it("starts each business on words from its own lists", () => {
    for (const { text } of businesses) {
      const idea = ideaFor(text);
      for (const part of ["business", "audience", "feel"] as IdeaPart[])
        expect(optionsFor(idea, part)).toContain(idea[part]);
    }
  });

  it("keeps the look when only the audience changes, and takes it off for words it hasn't dressed", () => {
    expect(lookFor(changeIdea(firstIdea, "audience", "night-shift nurses"))).toBe(lookFor(firstIdea));
    expect(lookFor(changeIdea(firstIdea, "feel", "slightly unhinged"))).toBeNull();
    const own = changeIdea(firstIdea, "business", "a mobile dog groomer");
    expect(lookFor(own)).toBeNull();
    expect(optionsFor(own, "feel")).toContain(own.feel);
  });

  it("tidies typed words and ignores empty ones", () => {
    expect(changeIdea(firstIdea, "business", "  a  mobile \n dog groomer ").business).toBe("a mobile dog groomer");
    expect(changeIdea(firstIdea, "feel", "   ")).toBe(firstIdea);
    expect(changeIdea(firstIdea, "business", "x".repeat(200)).business).toHaveLength(80);
  });

  it("reads as one sentence, ready to be a first message", () => {
    expect(ideaText(ideaFor("a cider house"))).toBe(
      "I’m starting a cider house for weekend visitors and it should feel sunny.",
    );
  });
});
