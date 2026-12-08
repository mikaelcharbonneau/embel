import type { StockColour, StockOrientation, StockSearchPhoto, StockSearchRequest } from "@/domain/custom-styles";
import type { SourceImage } from "./studio-state";

/**
 * Sample stock images for the screen until the Unsplash search route is connected. They are simple drawings made
 * here, not photos, and they carry no credit because nobody took them. `searchSampleStock` answers like the real
 * search: a query, an orientation and a colour narrow the list.
 */

type Shape = "stripes" | "horizon" | "window" | "arch" | "cup" | "type" | "sun" | "block";
type Sample = {
  id: string;
  label: string;
  category: string;
  tags: string[];
  bg: string;
  fg: string;
  shape: Shape;
  orientation: StockOrientation;
  colour: StockColour;
};

const SAMPLES: Sample[] = [
  {
    id: "s1",
    label: "Linen in morning light",
    category: "Interiors",
    tags: ["Textures"],
    bg: "#ebe3d6",
    fg: "#cdbfa6",
    shape: "stripes",
    orientation: "portrait",
    colour: "white",
  },
  {
    id: "s2",
    label: "Olive grove at dusk",
    category: "Nature",
    tags: ["Landscapes"],
    bg: "#a7a487",
    fg: "#6f7559",
    shape: "horizon",
    orientation: "landscape",
    colour: "green",
  },
  {
    id: "s3",
    label: "Window shadow on plaster",
    category: "Interiors",
    tags: [],
    bg: "#e6ddd0",
    fg: "#bfae94",
    shape: "window",
    orientation: "landscape",
    colour: "white",
  },
  {
    id: "s4",
    label: "Clay vase",
    category: "Objects",
    tags: ["Ceramics"],
    bg: "#d8c7b0",
    fg: "#8c6a4a",
    shape: "arch",
    orientation: "portrait",
    colour: "orange",
  },
  {
    id: "s5",
    label: "Stoneware cup",
    category: "Objects",
    tags: ["Ceramics"],
    bg: "#f0ebe3",
    fg: "#9a7b5f",
    shape: "cup",
    orientation: "portrait",
    colour: "white",
  },
  {
    id: "s6",
    label: "Old serif specimen",
    category: "Type",
    tags: ["Print"],
    bg: "#f3efe6",
    fg: "#2e2a25",
    shape: "type",
    orientation: "squarish",
    colour: "black_and_white",
  },
  {
    id: "s7",
    label: "Desert sun",
    category: "Nature",
    tags: ["Landscapes"],
    bg: "#e9d9bf",
    fg: "#b98f62",
    shape: "sun",
    orientation: "landscape",
    colour: "orange",
  },
  {
    id: "s8",
    label: "Concrete stair",
    category: "Architecture",
    tags: ["Textures"],
    bg: "#cfccc6",
    fg: "#a19d95",
    shape: "block",
    orientation: "squarish",
    colour: "black_and_white",
  },
  {
    id: "s9",
    label: "Night market sign",
    category: "Architecture",
    tags: [],
    bg: "#1d1b2a",
    fg: "#ffb020",
    shape: "sun",
    orientation: "portrait",
    colour: "black",
  },
  {
    id: "s10",
    label: "Oak grain",
    category: "Objects",
    tags: ["Textures"],
    bg: "#c9a77f",
    fg: "#a7845c",
    shape: "stripes",
    orientation: "landscape",
    colour: "orange",
  },
  {
    id: "s11",
    label: "Arched doorway",
    category: "Architecture",
    tags: [],
    bg: "#e8dccb",
    fg: "#c4a27e",
    shape: "arch",
    orientation: "portrait",
    colour: "yellow",
  },
  {
    id: "s12",
    label: "Sea fog",
    category: "Nature",
    tags: ["Landscapes"],
    bg: "#d9dedd",
    fg: "#b8c1c0",
    shape: "horizon",
    orientation: "landscape",
    colour: "teal",
  },
];

export const STOCK_CATEGORIES = [
  "All",
  "Interiors",
  "Nature",
  "Landscapes",
  "Objects",
  "Ceramics",
  "Textures",
  "Architecture",
  "Type",
  "Print",
] as const;
export type StockCategory = (typeof STOCK_CATEGORIES)[number];

const SIZES: Record<StockOrientation, { width: number; height: number }> = {
  portrait: { width: 600, height: 800 },
  landscape: { width: 800, height: 600 },
  squarish: { width: 700, height: 700 },
};

function drawing(sample: Sample) {
  const { width: w, height: h } = SIZES[sample.orientation];
  const f = sample.fg;
  const art: Record<Shape, string> = {
    sun: `<circle cx="${w * 0.66}" cy="${h * 0.34}" r="${w * 0.2}" fill="${f}"/>`,
    arch: `<path d="M${w * 0.28} ${h} V${h * 0.6} A${w * 0.22} ${w * 0.22} 0 0 1 ${w * 0.72} ${h * 0.6} V${h} Z" fill="${f}"/>`,
    horizon: `<rect y="${h * 0.6}" width="${w}" height="${h * 0.4}" fill="${f}"/>`,
    block: `<rect x="${w * 0.16}" y="${h * 0.24}" width="${w * 0.48}" height="${h * 0.52}" fill="${f}"/>`,
    stripes: Array.from({ length: Math.ceil(w / 10) + 20 }, (_, i) => {
      const x = i * 10 - 100;
      return `<line x1="${x}" y1="0" x2="${x + h * 0.18}" y2="${h}" stroke="${f}" stroke-width="2" opacity="0.7"/>`;
    }).join(""),
    window: `<rect x="${w * 0.22}" y="${h * 0.14}" width="${w * 0.56}" height="${h * 0.62}" fill="none" stroke="${f}" stroke-width="8"/><path d="M${w / 2} ${h * 0.14}V${h * 0.76}M${w * 0.22} ${h * 0.45}H${w * 0.78}" stroke="${f}" stroke-width="8"/>`,
    cup: `<path d="M${w * 0.33} ${h * 0.48}H${w * 0.67}V${h * 0.6}A${w * 0.17} ${h * 0.18} 0 0 1 ${w * 0.33} ${h * 0.6}Z" fill="${f}"/>`,
    type: `<text x="50%" y="56%" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${w * 0.26}" fill="${f}">Aa</text>`,
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${sample.bg}"/>${art[sample.shape]}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function toSource(sample: Sample): SourceImage {
  const src = drawing(sample);
  return {
    key: `stock:${sample.id}`,
    origin: "stock",
    src,
    thumb: src,
    ...SIZES[sample.orientation],
    label: sample.label,
    detail: sample.category,
    colour: sample.bg,
    credit: null,
    stock: null,
  };
}

/** The search box wins; otherwise the category (All shows everything). */
export function stockQuery(search: string, category: StockCategory) {
  const text = search.trim();
  return text || (category === "All" ? "" : category);
}

export async function searchSampleStock(
  request: Pick<StockSearchRequest, "query" | "orientation" | "color">,
): Promise<SourceImage[]> {
  const query = request.query.trim().toLowerCase();
  const matches = SAMPLES.filter((sample) => {
    const words = [sample.label, sample.category, ...sample.tags].join(" ").toLowerCase();
    if (query && !query.split(/\s+/u).every((word) => words.includes(word))) return false;
    if (request.orientation && sample.orientation !== request.orientation) return false;
    if (request.color && sample.colour !== request.color) return false;
    return true;
  });
  return matches.map(toSource);
}

const UTM = "utm_source=embel&utm_medium=referral";
const withUtm = (url: string) => `${url}${url.includes("?") ? "&" : "?"}${UTM}`;

/** A real Unsplash search result as the screen shows it, with the credit Unsplash requires. */
export function fromStockPhoto(photo: StockSearchPhoto): SourceImage {
  return {
    key: `stock:${photo.id}`,
    origin: "stock",
    src: photo.imageUrl,
    thumb: photo.thumbUrl,
    width: photo.width,
    height: photo.height,
    label: photo.alt ?? `Photo by ${photo.photographerName}`,
    detail: photo.photographerName,
    colour: photo.colour,
    credit: {
      name: photo.photographerName,
      profileUrl: withUtm(photo.photographerUrl),
      photoUrl: withUtm(photo.photoUrl),
    },
    stock: photo,
  };
}

/** How the screen asks for stock images: sample drawings now, the Unsplash route once it is connected. */
export type StockSource = (
  request: Pick<StockSearchRequest, "query" | "orientation" | "color">,
  signal: AbortSignal,
) => Promise<SourceImage[]>;
