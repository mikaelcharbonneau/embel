/**
 * The light of the page: what the sky, the sun and the air look like at every hour between
 * five in the morning and noon. Everything on the page that depends on the time reads it here,
 * so the sky behind the text and the field in front of it always agree.
 */

export const FIRST_HOUR = 5;
export const LAST_HOUR = 12;

export type Rgb = readonly [number, number, number];

export type Light = {
  hour: number;
  /** Sky colours, from the top of the window down to the horizon. */
  top: Rgb;
  middle: Rgb;
  low: Rgb;
  /** The glow around the place where the sun comes up, and how strong it is. */
  glow: Rgb;
  glowAmount: number;
  /** Direct light. */
  sun: Rgb;
  sunAmount: number;
  /** Degrees above the horizon, and to the right of the middle of the view. */
  sunHeight: number;
  sunSide: number;
  /** Light from the whole sky. */
  ambient: Rgb;
  ambientAmount: number;
  /** Distance haze, and the mist that lies between the hills at sunrise. */
  haze: Rgb;
  hazeAmount: number;
  mist: number;
  /** 1 in the dark, when every colour looks the same; 0 once the light has them all apart. */
  night: number;
  stars: number;
  /** Clouds: the side that faces the sun, and how much of the sky they take. */
  cloud: Rgb;
  cloudAmount: number;
  /** How far the flowers have opened. */
  open: number;
  /** The lamp behind the farmhouse window. */
  lamp: number;
};

type Key = Omit<Light, "top" | "middle" | "low" | "glow" | "sun" | "ambient" | "haze" | "cloud"> & {
  top: string;
  middle: string;
  low: string;
  glow: string;
  sun: string;
  ambient: string;
  haze: string;
  cloud: string;
};

const KEYS: readonly Key[] = [
  {
    hour: 5,
    top: "#101a3d",
    middle: "#1d2b57",
    low: "#2c4076",
    glow: "#4a5f97",
    glowAmount: 0.25,
    sun: "#8ea3d8",
    sunAmount: 0.16,
    sunHeight: -9,
    sunSide: 7,
    ambient: "#6d84c4",
    ambientAmount: 0.34,
    haze: "#22335f",
    hazeAmount: 0.8,
    mist: 0.15,
    night: 1,
    stars: 1,
    cloud: "#31447a",
    cloudAmount: 0.3,
    open: 0,
    lamp: 1,
  },
  {
    hour: 5.7,
    top: "#152450",
    middle: "#24396f",
    low: "#4d689f",
    glow: "#e3b083",
    glowAmount: 0.36,
    sun: "#9fb0dc",
    sunAmount: 0.15,
    sunHeight: -6,
    sunSide: 7,
    ambient: "#7f94cd",
    ambientAmount: 0.36,
    haze: "#3b4c7c",
    hazeAmount: 0.9,
    mist: 0.4,
    night: 0.86,
    stars: 0.2,
    cloud: "#4f6399",
    cloudAmount: 0.36,
    open: 0.02,
    lamp: 1,
  },
  {
    hour: 6.3,
    top: "#1f3b78",
    middle: "#456aa6",
    low: "#d9bfa6",
    glow: "#fbc07c",
    glowAmount: 0.66,
    sun: "#f2b38a",
    sunAmount: 0.2,
    sunHeight: -1.5,
    sunSide: 7,
    ambient: "#93a5d6",
    ambientAmount: 0.5,
    haze: "#8790aa",
    hazeAmount: 1,
    mist: 0.8,
    night: 0.55,
    stars: 0,
    cloud: "#d9a98c",
    cloudAmount: 0.42,
    open: 0.12,
    lamp: 0.9,
  },
  {
    hour: 6.8,
    top: "#5b91d2",
    middle: "#a9c2d6",
    low: "#f8cf9d",
    glow: "#ffd08a",
    glowAmount: 0.95,
    sun: "#ffb26e",
    sunAmount: 1,
    sunHeight: 3.7,
    sunSide: 7.5,
    ambient: "#b9bfdd",
    ambientAmount: 0.55,
    haze: "#e3b99c",
    hazeAmount: 1.1,
    mist: 1,
    night: 0.14,
    stars: 0,
    cloud: "#ffc69a",
    cloudAmount: 0.75,
    open: 0.45,
    lamp: 0.5,
  },
  {
    hour: 7.4,
    top: "#78a8de",
    middle: "#d5dbde",
    low: "#fce1b8",
    glow: "#ffe2b4",
    glowAmount: 0.95,
    sun: "#ffd19a",
    sunAmount: 0.95,
    sunHeight: 9,
    sunSide: 9,
    ambient: "#ccd3e6",
    ambientAmount: 0.5,
    haze: "#efd5bd",
    hazeAmount: 0.8,
    mist: 0.45,
    night: 0,
    stars: 0,
    cloud: "#fff0dc",
    cloudAmount: 0.7,
    open: 0.85,
    lamp: 0,
  },
  {
    hour: 9,
    top: "#7cb4ea",
    middle: "#c4def2",
    low: "#f6eedd",
    glow: "#fff3d8",
    glowAmount: 0.55,
    sun: "#ffecc8",
    sunAmount: 0.85,
    sunHeight: 27,
    sunSide: 22,
    ambient: "#cfdff0",
    ambientAmount: 0.44,
    haze: "#d9e3e8",
    hazeAmount: 0.55,
    mist: 0.08,
    night: 0,
    stars: 0,
    cloud: "#ffffff",
    cloudAmount: 0.6,
    open: 1,
    lamp: 0,
  },
  {
    hour: 12,
    top: "#7bb9f0",
    middle: "#a8d3f5",
    low: "#dbeef8",
    glow: "#ffffff",
    glowAmount: 0.25,
    sun: "#fff8e8",
    sunAmount: 0.9,
    sunHeight: 58,
    sunSide: 48,
    ambient: "#cfe3f7",
    ambientAmount: 0.44,
    haze: "#c6ddeb",
    hazeAmount: 0.48,
    mist: 0,
    night: 0,
    stars: 0,
    cloud: "#ffffff",
    cloudAmount: 0.62,
    open: 1,
    lamp: 0,
  },
];

const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

/** A hex colour as linear light, which is what gets mixed and what the shaders work in. */
export function linear(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return [channel(((value >> 16) & 255) / 255), channel(((value >> 8) & 255) / 255), channel((value & 255) / 255)];
}

/* Colours are mixed in OKLab, so that night turns to morning without going through grey. */
const toLab = ([r, g, b]: Rgb): Rgb => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const fromLab = ([L, a, b]: Rgb): Rgb => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    Math.max(0, 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    Math.max(0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    Math.max(0, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
};
const COLOURS = ["top", "middle", "low", "glow", "sun", "ambient", "haze", "cloud"] as const;
const LEVELS = [
  "glowAmount",
  "sunAmount",
  "sunHeight",
  "sunSide",
  "ambientAmount",
  "hazeAmount",
  "mist",
  "night",
  "stars",
  "cloudAmount",
  "open",
  "lamp",
] as const;

const LAB_KEYS = KEYS.map(
  (key) =>
    Object.fromEntries(COLOURS.map((name) => [name, toLab(linear(key[name]))])) as Record<
      (typeof COLOURS)[number],
      Rgb
    >,
);

const mix = (a: number, b: number, part: number) => a + (b - a) * part;

/** The light at an hour; outside five to noon it stays what it is at the nearest end. */
export function lightAt(hour: number): Light {
  const at = Math.min(LAST_HOUR, Math.max(FIRST_HOUR, hour));
  let index = 0;
  while (index < KEYS.length - 2 && KEYS[index + 1]!.hour <= at) index++;
  const from = KEYS[index]!;
  const to = KEYS[index + 1]!;
  const part = (at - from.hour) / (to.hour - from.hour);
  const light = { hour: at } as Record<string, number | Rgb>;
  for (const name of COLOURS) {
    const a = LAB_KEYS[index]![name];
    const b = LAB_KEYS[index + 1]![name];
    light[name] = fromLab([mix(a[0], b[0], part), mix(a[1], b[1], part), mix(a[2], b[2], part)]);
  }
  for (const name of LEVELS) light[name] = mix(from[name], to[name], part);
  return light as unknown as Light;
}
