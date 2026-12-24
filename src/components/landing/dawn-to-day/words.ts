/** The sentence that starts a brand: three words to change instead of an empty page. */

export type BlankName = "what" | "who" | "feel";
export type Words = Record<BlankName, string>;

export const FIRST_WORDS: Words = {
  what: "a flower farm",
  who: "people who buy local",
  feel: "warm and plain-spoken",
};

export const SUGGESTIONS: Record<BlankName, { label: string; options: readonly string[] }> = {
  what: {
    label: "What you're starting",
    options: [
      "a flower farm",
      "a coffee roaster",
      "a hot sauce",
      "an app for runners",
      "a language school",
      "a repair shop",
    ],
  },
  who: {
    label: "Who it's for",
    options: [
      "people who buy local",
      "busy families",
      "small teams",
      "people starting over",
      "restaurants and shops",
      "anyone new in town",
    ],
  },
  feel: {
    label: "How it should feel",
    options: [
      "warm and plain-spoken",
      "calm and precise",
      "bold and a little odd",
      "quick and modern",
      "playful but not childish",
      "like it's always been here",
    ],
  },
};

const tidy = (words: string) =>
  words
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[.!?,;:]+$/u, "");

/** The sentence as it goes to Embel. An emptied blank leaves its part out. */
export function sentence(words: Words): string {
  const what = tidy(words.what);
  const who = tidy(words.who);
  const feel = tidy(words.feel);
  const parts: string[] = [];
  if (what) parts.push(`I'm starting ${what}${who ? ` for ${who}` : ""}.`);
  else if (who) parts.push(`I'm starting something for ${who}.`);
  if (feel) parts.push(`It should feel ${feel}.`);
  return parts.join(" ");
}
