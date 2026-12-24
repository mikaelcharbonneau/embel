/**
 * One visit to the page is one morning. This file turns the scroll position into an hour, and into
 * the place where the camera stands: up over the field for the big views, down among the flowers
 * while there is something to read. It knows nothing about React, the canvas or the page's markup.
 */

export type SectionId =
  "start" | "questions" | "steps" | "sunrise" | "kit" | "brands" | "price" | "answers" | "begin" | "foot";

/** The sections with a time of their own, in order. There are eight, like the squares of the mark. */
export const HOURS: ReadonlyArray<{ id: SectionId; hour: number; name: string }> = [
  { id: "start", hour: 5, name: "Start" },
  { id: "questions", hour: 5 + 25 / 60, name: "The questions" },
  { id: "steps", hour: 5 + 45 / 60, name: "How it works" },
  { id: "kit", hour: 7.5, name: "What you get" },
  { id: "brands", hour: 9, name: "Examples" },
  { id: "price", hour: 10.5, name: "Price" },
  { id: "answers", hour: 11.25, name: "Answers" },
  { id: "begin", hour: 12, name: "Begin" },
];

/** Where the camera is: its height above the ground in metres, and the horizon as a part of the window's height. */
export type Shot = { eye: number; horizon: number };
export type Moment = Shot & { hour: number };
type Stop = Moment & { at: number };

const OVER_THE_FIELD = 3.2;
const AMONG_THE_FLOWERS: Shot = { eye: 1.35, horizon: 0.955 };
const LEAVING: Shot = { eye: 0.95, horizon: 0.85 };

export type Measures = {
  /** The height of the window, and how far the page scrolls. */
  window: number;
  end: number;
  /** The top of each section and its height, from the top of the page. */
  sections: Record<SectionId, { top: number; height: number }>;
  /** How far the words of the first and the last screen reach down, as a part of the window. */
  startReach: number;
  beginReach: number;
  /** How far the hills rise above the horizon, as a part of the window. */
  hills: number;
};

const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

export function stopsFor({ window: tall, end, sections, startReach, beginReach, hills }: Measures): Stop[] {
  /** The horizon that keeps the hills clear of the words above them. */
  const below = (reach: number) => between(0.58, reach + hills + 16 / tall, 0.9);
  const start: Shot = { eye: OVER_THE_FIELD, horizon: below(startReach) };
  const sunrise: Shot = { eye: OVER_THE_FIELD, horizon: 0.52 };
  const begin: Shot = { eye: OVER_THE_FIELD, horizon: below(beginReach) };
  const { questions, steps, sunrise: rise, kit, brands, price, answers, begin: noon, foot } = sections;
  const held = Math.max(0, rise.height - tall);
  const stops: Stop[] = [
    { at: 0, hour: 5, ...start },
    { at: tall * 0.1, hour: 5.03, ...start },
    { at: Math.min(questions.top, tall * 0.85), hour: 5 + 25 / 60, ...AMONG_THE_FLOWERS },
    { at: steps.top - tall * 0.4, hour: 5.75, ...AMONG_THE_FLOWERS },
    { at: rise.top - tall * 0.95, hour: 6.05, ...AMONG_THE_FLOWERS },
    // The sun comes up over an empty screen, and the flowers open.
    { at: rise.top, hour: 6.25, ...sunrise },
    { at: rise.top + held * 0.8, hour: 7.2, ...sunrise },
    { at: rise.top + held, hour: 7.3, ...sunrise },
    { at: kit.top - tall * 0.2, hour: 7.5, ...AMONG_THE_FLOWERS },
    { at: brands.top - tall * 0.4, hour: 9, ...AMONG_THE_FLOWERS },
    { at: price.top - tall * 0.4, hour: 10.5, ...AMONG_THE_FLOWERS },
    { at: answers.top - tall * 0.3, hour: 11.25, ...AMONG_THE_FLOWERS },
    { at: noon.top - tall * 0.8, hour: 11.85, ...AMONG_THE_FLOWERS },
    { at: noon.top - tall * 0.05, hour: 12, ...begin },
    { at: foot.top - tall * 0.95, hour: 12, ...begin },
    { at: end, hour: 12, ...LEAVING },
  ];
  // A very tall or very short window can push two stops past each other; time never runs back.
  let last = 0;
  for (const stop of stops) last = stop.at = Math.max(last, stop.at);
  return stops;
}

const eased = (part: number) => part * part * (3 - 2 * part);
const mix = (from: number, to: number, part: number) => from + (to - from) * part;

export function momentAt(stops: readonly Stop[], scroll: number, still = false): Moment {
  let index = 0;
  while (index < stops.length - 2 && stops[index + 1]!.at <= scroll) index++;
  const from = stops[index]!;
  const to = stops[index + 1] ?? from;
  const part = to.at > from.at ? between(0, (scroll - from.at) / (to.at - from.at), 1) : 1;
  const hour = mix(from.hour, to.hour, part);
  // Without large movements: one place for the whole visit, and only the light changes.
  if (still) return { hour, ...AMONG_THE_FLOWERS };
  return {
    hour,
    eye: mix(from.eye, to.eye, eased(part)),
    horizon: mix(from.horizon, to.horizon, eased(part)),
  };
}

/** The section whose hour it is, as its place in HOURS. */
export function sectionAt(hour: number): number {
  let index = 0;
  // A quarter of a minute of slack, because the hours are fractions.
  while (index < HOURS.length - 1 && HOURS[index + 1]!.hour <= hour + 0.004) index++;
  return index;
}

/** 5.4167 is 5:25. */
export function clock(hour: number): string {
  const minutes = Math.round(hour * 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** From this hour on the sky is bright, and the page is written in dark ink. */
export const DAYLIGHT = 6.62;
