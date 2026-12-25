import { AI_MODEL_COPY, DEFAULT_AI_MODEL } from "@/domain/ai-models";
import {
  formatMonthlyPrice,
  PLAN_CATALOG,
  PLAN_MAX_MEMBERS,
  PLAN_MONTHLY_CREDITS,
  type PlanId,
} from "@/domain/billing";
import { COMPLETE_BRAND_CREDITS } from "@/domain/step-credits";

/*
 * Every word of the landing page (docs/landing-quiet-gallery.md). The voice is calm and sure: sentences under eight words,
 * no jokes, no exclamation marks. tests/client/landing-quiet-gallery.test.tsx keeps it that way and checks the facts.
 */

/** The sentence the page follows from the first screen to the last file. */
export const TEA_IDEA = "A tea for people who sleep badly.";

export const sections = [
  { id: "examples", label: "Examples" },
  { id: "how-it-works", label: "How it works" },
  { id: "pricing", label: "Pricing" },
  { id: "faq", label: "FAQ" },
] as const;

export const begin = "Begin";
export const signIn = "Sign in";
export const openEmbel = "Open Embel";

export const hero = {
  title: "A whole brand, from one idea.",
  text: "Research and strategy first. Then the name, the logo, the rest.",
  picture: "A teal tea tin with the Quettle logo, on a yellow set.",
  tabs: "One brand, four moments",
} as const;

export const field = {
  label: "Your idea",
  placeholder: "Describe your idea",
  empty: "Write one sentence to begin.",
  notKept: "Your idea couldn’t be kept. Copy it, then begin again.",
} as const;

export const moments = [
  {
    id: "strategy",
    label: "Strategy",
    picture: "Embel asks which direction should define the tea brand and offers three, each with its reasons.",
  },
  {
    id: "name",
    label: "Name",
    picture: "A wall of name ideas, each in its own letters and color. Quettle is one of them.",
  },
  { id: "logo", label: "Logo", picture: "Six logo concepts for Quettle, side by side." },
  {
    id: "identity",
    label: "Identity",
    picture: "Three creative directions for Quettle, each with its own colors, letters and uses.",
  },
] as const;
export type MomentId = (typeof moments)[number]["id"];

export const examples = {
  title: "Each began as one sentence.",
  text: "Made in Embel for invented companies. The pictures are staged.",
  items: {
    raft: {
      idea: "A swim school for adults who never learned.",
      name: "Raft",
      picture: "A terracotta swimming board with the Raft logo, a swimmer over two waves.",
    },
    patch: {
      idea: "A repair van for bicycles that comes to your door.",
      name: "Patch",
      picture: "A blue toolbox with the name Patch, on a yellow set.",
    },
    regrind: {
      idea: "Soap made from used coffee grounds.",
      name: "Regrind",
      picture: "A brown bar of soap with the name Regrind pressed into it, on a plum block.",
    },
    dimble: {
      idea: "A plant shop for dark apartments.",
      name: "Dimble",
      picture: "A small plant in an aubergine pot with the Dimble logo, a plant under a lamp in a house.",
    },
    whisken: {
      idea: "An app that reads recipes aloud while you cook.",
      name: "Whisken",
      picture: "A phone standing in flour, showing the Whisken logo, a steaming pot with a microphone.",
    },
    nightshelf: {
      idea: "A small bookshop that only opens at night.",
      name: "Nightshelf",
      picture: "A red cloth bag with books and the Nightshelf logo, a moon over a row of books.",
    },
  },
} as const;

export const how = {
  title: "You decide at every step.",
  text: "Stop whenever you like. Your place is kept.",
  steps: [
    {
      title: "Say what it is.",
      said: TEA_IDEA,
      text: "One sentence is enough.",
      picture: "A plain white tin, alone.",
    },
    {
      title: "Find your place.",
      said: "Your mind is off duty.",
      text: "Real competitors first. Then your people and your position.",
      picture: "The plain white tin in front of a row of tins that look the same.",
    },
    {
      title: "Choose a name.",
      said: "Quettle.",
      text: "A hundred names to begin with. Check the ones you like.",
      picture: "The white tin with the name Quettle in plain black letters.",
    },
    {
      title: "Choose a look.",
      said: null,
      text: "Six logos, then three directions. Keep one of each.",
      picture: "The tin in deep teal with the finished Quettle logo, on yellow.",
    },
    {
      title: "Take everything.",
      said: null,
      text: "Logos, colors, templates and guidelines. Yours on every plan.",
      picture: "The Quettle tin with its box, a card and a tea bag, all with the logo.",
    },
  ],
} as const;

export const features = {
  title: "Small choices, one after another.",
  text: "Never a blank page.",
  research: {
    title: "Research before opinions.",
    text: "See who else is there. Then choose what sets you apart.",
    question: "Which direction should define your tea brand?",
    options: ["Your mind is off duty", "Bedtime without pressure", "An offline moment"],
    chosen: "Chosen",
  },
  names: {
    title: "Names you can check.",
    text: "Look one up before you love it.",
    name: "Quettle",
    checks: ["Domains", "Handles", "Trademarks"],
    check: "Check",
  },
  model: {
    title: "Your choice of AI.",
    text: "Embel’s own pick, or Claude Opus.",
    label: "AI model",
    // The two that are switched on (docs/ai-models.md), as the app's own menu names them.
    options: [AI_MODEL_COPY[DEFAULT_AI_MODEL], AI_MODEL_COPY["claude-opus-5-6"]],
  },
  directions: {
    title: "Three directions.",
    text: "You keep one.",
    picture: "Three creative directions for Regrind: one in plum and pink, one in cream and blue, one in green.",
  },
} as const;

export const comparison = {
  title: "One request, two answers.",
  text: "The same idea, given to both.",
  chat: {
    title: "An AI chat",
    text: "Asked once to make it a brand. December 24, 2026.",
    more: "Read all 966 words",
  },
  embel: {
    title: "Embel",
    text: "Eleven small choices, then finished files.",
    picture: "The Quettle brand board: the logo on light and on dark, four colors and two typefaces.",
  },
} as const;

/** Whole brands a plan's monthly credits cover, every step done once. */
export const wholeBrands = (plan: PlanId) => Math.floor(PLAN_MONTHLY_CREDITS[plan] / COMPLETE_BRAND_CREDITS);

const plan = (id: PlanId, brands: string, people: string, picture: string) => ({
  id,
  name: PLAN_CATALOG[id].name,
  price: formatMonthlyPrice(PLAN_CATALOG[id].monthlyPriceCents),
  brands,
  credits: `${PLAN_MONTHLY_CREDITS[id]} credits. ${people}`,
  picture,
});

export const pricing = {
  title: "Begin free. Pay when you need more.",
  text: `A whole brand takes ${COMPLETE_BRAND_CREDITS} credits.`,
  month: "a month",
  plans: [
    plan("free", "One whole brand a month.", "Just you.", "One teal book on a white shelf."),
    plan(
      "pro",
      "Seven whole brands a month.",
      `Up to ${PLAN_MAX_MEMBERS.pro} people.`,
      "Seven books in seven colors on the same shelf.",
    ),
    plan(
      "studio",
      "Twenty-six whole brands a month.",
      `Up to ${PLAN_MAX_MEMBERS.studio} people.`,
      "Twenty-six books in many colors, filling the shelf.",
    ),
  ],
  choose: (name: string) => `Choose ${name}`,
  note: "US dollars, taxes added at checkout. Unused credits end with the month.",
} as const;

export const faq = {
  title: "Before you begin.",
  picture: "A yellow cup of tea with the Quettle tag, on a dark teal set.",
  questions: [
    { question: "Do I need design skills?", answer: "No. You choose, Embel draws." },
    { question: "Is the result mine?", answer: "Yes, on every plan. For business too." },
    { question: "Can I change my mind?", answer: "Yes. Go back to any step." },
    {
      question: "What do I get?",
      answer: "Logos, colors, templates, banners and guidelines. Logos come as PNG files. Fonts come as links.",
    },
    {
      question: "Is the name free to use?",
      answer: "Embel can check domains, handles and trademarks. Not every register, so search again yourself.",
    },
    {
      question: "What happens to my idea?",
      answer: "It stays private to your account. AI providers read only what’s needed. It trains no AI models.",
      link: { href: "/privacy", label: "Read the privacy policy" },
    },
    { question: "What if a step fails?", answer: "Its credits come back by themselves." },
    { question: "Can I cancel?", answer: "Anytime. The plan ends with its month." },
  ],
} as const;

export const closing = {
  title: "Know who you are.",
  text: "One sentence is enough. Take your time.",
  picture: "Seven things still blank and white: a tin, a swimming board, a toolbox, soap, a pot, a bag and a phone.",
} as const;

export const footerLinks = [
  { href: "/help", label: "Help" },
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
] as const;
