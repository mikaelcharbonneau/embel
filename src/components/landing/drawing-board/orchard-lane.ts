import { orchardLaneOutlines } from "./orchard-lane-outlines";

/** Orchard Lane Cider, the example brand the page follows from its first sentence to its files. Embel drew the logos
 * and the directions; the name, the strategy and the slogan were written for the example. */
export const orchardLane = {
  name: "Orchard Lane Cider",
  request:
    "A family cidery in the Eastern Townships of Quebec making dry, small-batch craft ciders from heritage apple varieties grown on our own orchard, with a tasting room open on weekends and sales to restaurants and wine shops.",
};

/** A line, circle or edge found in the picture itself. Positions and sizes are in the file's own pixels. */
export type LogoGuide =
  | { kind: "circle"; cx: number; cy: number; r: number; label: [x: number, y: number] }
  | { kind: "line"; from: [x: number, y: number]; to: [x: number, y: number]; note?: string; label?: [number, number] };

export type OrchardLaneLogo = {
  id: keyof typeof orchardLaneOutlines;
  /** What the picture shows, for people who can't see it. */
  shows: string;
  /** The edges of the drawing inside its 1024 x 1024 picture: left, top, right, bottom. */
  box: [left: number, top: number, right: number, bottom: number];
  guides: LogoGuide[];
};

/** The six logos from one real request, with the circles and angles measured on each (within 3 px of the picture). */
export const orchardLaneLogos: OrchardLaneLogo[] = [
  {
    id: "apple",
    shows: "An apple with a stem and a leaf, built from three wide stripes",
    box: [133, 121, 893, 905],
    guides: [
      { kind: "circle", cx: 692, cy: 524, r: 184, label: [876, 524] },
      { kind: "circle", cx: 670, cy: 691, r: 225, label: [670, 916] },
      { kind: "circle", cx: 724, cy: 328, r: 196, label: [585, 190] },
      { kind: "line", from: [513, 60], to: [513, 966] },
    ],
  },
  {
    id: "monogram",
    shows: "The letters o, l and c joined in one shape, with a small apple inside the o",
    box: [60, 194, 963, 907],
    guides: [
      { kind: "circle", cx: 283, cy: 695, r: 225, label: [124, 536] },
      { kind: "circle", cx: 828, cy: 525, r: 330, label: [595, 292] },
      { kind: "circle", cx: 820, cy: 617, r: 196, label: [820, 813] },
      { kind: "circle", cx: 832, cy: 619, r: 107, label: [832, 512] },
      { kind: "line", from: [0, 906], to: [1023, 906] },
    ],
  },
  {
    id: "rows",
    shows: "Three orchard rows rising to the right above the name Orchard Lane Cider",
    box: [47, 219, 979, 802],
    guides: [
      { kind: "circle", cx: 924, cy: 559, r: 344, label: [634, 269] },
      { kind: "circle", cx: 652, cy: 600, r: 284, label: [404, 352] },
      { kind: "circle", cx: 421, cy: 642, r: 235, label: [208, 429] },
      { kind: "line", from: [180, 501], to: [1010, 162], note: "22°", label: [1010, 162] },
      { kind: "line", from: [0, 606], to: [1026, 606] },
    ],
  },
  {
    id: "leaves",
    shows: "Three curved leaves, each taller than the one before",
    box: [69, 131, 957, 905],
    guides: [
      { kind: "circle", cx: 289, cy: 692, r: 201, label: [289, 491] },
      { kind: "circle", cx: 547, cy: 632, r: 409, label: [257, 343] },
      { kind: "circle", cx: 1065, cy: 286, r: 205, label: [860, 286] },
      { kind: "line", from: [160, 884], to: [1000, 53], note: "45°", label: [1000, 53] },
      { kind: "line", from: [0, 905], to: [1026, 905] },
    ],
  },
  {
    id: "emblem",
    shows: "A framed scene with an apple branch, a barn and orchard rows above the name Orchard Lane Cider",
    box: [42, 53, 980, 984],
    guides: [
      { kind: "circle", cx: 510, cy: 539, r: 485, label: [853, 196] },
      { kind: "circle", cx: 511, cy: 318, r: 664, label: [980, 788] },
      { kind: "line", from: [511, 0], to: [511, 1040] },
    ],
  },
  {
    id: "farm",
    shows: "An apple whose stripes are orchard rows, with a small house, above the name Orchard Lane Cider",
    box: [28, 45, 996, 967],
    guides: [
      { kind: "circle", cx: 669, cy: 421, r: 182, label: [798, 292] },
      { kind: "circle", cx: 713, cy: 855, r: 345, label: [469, 611] },
      { kind: "circle", cx: 736, cy: 247, r: 202, label: [593, 104] },
      { kind: "line", from: [0, 742], to: [1024, 742] },
    ],
  },
];

export const orchardLaneLogoPicture = (id: OrchardLaneLogo["id"], size: "small" | "large") =>
  `/landing/drawing-board/orchard-lane-logo-${id}${size === "small" ? "-small" : ""}.webp`;

type Option = { title: string; text: string };

/** The questions of the journey in the app's own words, and what was picked for the example. */
export const orchardLaneChoices = {
  /** Descriptions only: these are real companies, so the page never names them. */
  competitors: [
    "A well-known Quebec cidery with sparkling ciders.",
    "Orchard and cidery with an agritourism focus.",
    "A Vermont craft cider brand sold in cans.",
  ],
  audiences: [
    { title: "Restaurant buyers", text: "Sommeliers looking for local dry ciders." },
    { title: "Food lovers on weekend trips", text: "Visitors touring the Eastern Townships." },
    { title: "Craft drink enthusiasts", text: "People who enjoy natural wine and craft beer." },
  ] satisfies Option[],
  positionings: [
    { title: "Heritage apples, honest cider", text: "Old varieties, nothing added." },
    { title: "The orchard in every glass", text: "Grown, pressed and bottled on one farm." },
    { title: "Quebec’s dry cider", text: "A drier, food-friendly alternative to sweet cider." },
  ] satisfies Option[],
  personalities: [
    { title: "Elegant and understated", text: "Quiet confidence, like a good wine label." },
    { title: "Lively and bright", text: "Fresh, sparkling and social." },
    { title: "Crafted and rustic", text: "Honest, warm and rooted in the land." },
  ] satisfies Option[],
  slogans: ["From our orchard to your table", "Grown here, pressed here", "Heritage apples, honest cider"],
};

export type BrandFile = { name: string; width: number; height: number; picture: string; on?: string };

const picture = (name: string) => `/landing/drawing-board/orchard-lane-${name}.webp`;

/** The pictures in the download, with their real sizes in pixels. */
export const orchardLaneFiles: BrandFile[][] = [
  [
    { name: "Brand board", width: 1600, height: 2200, picture: picture("brand-board") },
    { name: "Banner", width: 1500, height: 500, picture: picture("banner-wide") },
    { name: "Cover", width: 1584, height: 396, picture: picture("banner-cover") },
  ],
  [
    { name: "Square post", width: 1080, height: 1080, picture: picture("post-square") },
    { name: "Tall post", width: 1080, height: 1350, picture: picture("post-portrait") },
  ],
  [
    { name: "Logo", width: 1024, height: 1024, picture: picture("logo-rows") },
    { name: "Logo for dark colors", width: 1024, height: 1024, picture: picture("logo-reversed"), on: "#3b4a2a" },
    { name: "Profile picture", width: 1024, height: 1024, picture: picture("profile") },
  ],
];
