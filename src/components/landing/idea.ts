import type { LookId } from "./looks";

/** The sentence on the first screen: three words to change, each with a list and room to type. */
export type Idea = { business: string; audience: string; feel: string };
export type IdeaPart = keyof Idea;

type Business = { text: string; audiences: readonly string[]; feels: readonly { text: string; look: LookId }[] };

/** Embel has dressed these three businesses, three ways each, so these sentences can show a real result. */
export const businesses: readonly Business[] = [
  {
    text: "a hot sauce brand",
    audiences: ["adventurous home cooks", "local food lovers", "gift buyers"],
    feels: [
      { text: "crafted", look: "t2" },
      { text: "bold", look: "t1" },
      { text: "fiery", look: "t3" },
    ],
  },
  {
    text: "a cider house",
    audiences: ["weekend visitors", "restaurant buyers", "craft drink fans"],
    feels: [
      { text: "sunny", look: "o3" },
      { text: "rustic", look: "o1" },
      { text: "elegant", look: "o2" },
    ],
  },
  {
    text: "an analytics company",
    audiences: ["operations managers", "logistics directors", "customer success teams"],
    feels: [
      { text: "fast", look: "k2" },
      { text: "precise", look: "k1" },
      { text: "confident", look: "k3" },
    ],
  },
];
/** What the lists offer for a business Embel hasn't dressed yet. */
const others = {
  audiences: ["people nearby", "busy families", "other businesses"],
  feels: ["warm", "bold", "calm"],
} as const;

const known = (idea: Idea) => businesses.find((business) => business.text === idea.business);

export function ideaFor(text: string): Idea {
  const business = businesses.find((entry) => entry.text === text);
  return {
    business: text,
    audience: business?.audiences[0] ?? others.audiences[0],
    feel: business?.feels[0]!.text ?? others.feels[0],
  };
}

export const firstIdea = ideaFor(businesses[0]!.text);

export function optionsFor(idea: Idea, part: IdeaPart): readonly string[] {
  if (part === "business") return businesses.map((business) => business.text);
  const business = known(idea);
  if (part === "audience") return business?.audiences ?? others.audiences;
  return business?.feels.map((feel) => feel.text) ?? others.feels;
}

/** Another business starts its own sentence; the other two words change on their own. */
export function changeIdea(idea: Idea, part: IdeaPart, value: string): Idea {
  const text = value.trim().replace(/\s+/gu, " ").slice(0, 80);
  if (!text || text === idea[part]) return idea;
  return part === "business" ? ideaFor(text) : { ...idea, [part]: text };
}

/** The look this sentence has on this page, or null when Embel hasn't dressed it yet. */
export function lookFor(idea: Idea): LookId | null {
  return known(idea)?.feels.find((feel) => feel.text === idea.feel)?.look ?? null;
}

/** The sentence as the first message of a new brand. */
export const ideaText = (idea: Idea) =>
  `I’m starting ${idea.business} for ${idea.audience} and it should feel ${idea.feel}.`;
