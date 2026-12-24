import { legal } from "@/app/_brand/legal";

/** Answers match Help, Plans and the Terms; change them together. */
export const questions: readonly { question: string; answer: string }[] = [
  {
    question: "What do I end up with?",
    answer:
      "A strategy, a name, a logo, and a look with its colors, typefaces, templates and guidelines, in one download. The logo files are PNG images: as you chose it, on a transparent background, and in one color for dark backgrounds.",
  },
  {
    question: "Is it mine?",
    answer: "Yes. What you make is yours to use, for your business too, on every plan including Free.",
  },
  {
    question: "I already have a name. Is that a problem?",
    answer: "Not at all. Type it in when you reach the name, and carry on from there.",
  },
  {
    question: "Are the names safe to use?",
    answer:
      "Embel runs quick automated checks on web addresses, social handles and some trademark registers. They can miss things and they don’t reserve anything, so search properly before you print five thousand labels.",
  },
  {
    question: "Can I change my mind?",
    answer: "As often as you like. You can go back to an earlier step at any time.",
  },
  {
    question: "What are credits?",
    answer:
      "Steps that generate something use credits. Free comes with 30 a month, Pro with 150 and Studio with 500. If a step fails, its credits come back. Unused ones don’t carry over.",
  },
  {
    question: "Who sees my idea?",
    answer:
      "You and the people you invite. The AI providers that do the work receive what each step needs. Your content isn’t used to train AI models.",
  },
];

export const landingFooter: readonly { topic: string; links: readonly { label: string; href: string }[] }[] = [
  {
    topic: "The page",
    links: [
      { label: "How it works", href: "#steps" },
      { label: "Examples", href: "#examples" },
      { label: "Questions", href: "#questions" },
    ],
  },
  {
    topic: "The app",
    links: [
      { label: "Start free", href: "/sign-up" },
      { label: "Sign in", href: "/sign-in" },
      { label: "Plans", href: "/plans" },
    ],
  },
  {
    topic: "Help",
    links: [
      { label: "Help", href: "/help" },
      { label: "Write to us", href: `mailto:${legal.contactEmail}` },
    ],
  },
  {
    topic: "The small print",
    links: [
      { label: "Terms", href: "/terms" },
      { label: "Privacy", href: "/privacy" },
    ],
  },
];
