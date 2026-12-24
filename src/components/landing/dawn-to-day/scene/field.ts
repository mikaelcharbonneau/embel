/**
 * The flower farm. It is built from squares and nothing else, because the Embel mark is eight
 * squares around an empty middle, and every flower here is that mark: shut to a single square in
 * the dark, open to all eight by day.
 *
 * Everything is placed once, from a fixed seed, in metres. The camera stands at x 0, z 0 and looks
 * along z. Nothing in this file knows about the screen, the time or the scroll position.
 */

import { linear } from "./light";
import { MARK_SQUARE, MARK_SQUARES } from "./mark";

/** One square: where it is, how large, how far it moves when its flower opens, and what it is made of. */
export const SQUARE_BYTES = 40;
/** One corner of the ground: position, normal and colour. */
export const GROUND_BYTES = 28;

export type Field = {
  squares: ArrayBuffer;
  squareCount: number;
  ground: ArrayBuffer;
  triangles: Uint32Array;
};

export type FieldOptions = {
  /** Half the width of the view divided by the focal length: how wide the farm has to be. */
  spread: number;
  /** 1 plants everything; a phone gets by with less. */
  density: number;
};

/** A square stays as it is, grows from nothing as its flower opens, or shines by itself at night. */
export const SquareKind = { plain: 0, eye: 1, lamp: 2 } as const;
export type SquareKind = (typeof SquareKind)[keyof typeof SquareKind];

const HOUSE = { x: 74, z: 296 };
/** The lit window, measured from the middle of the farmhouse's doorstep. */
const LAMP = { x: 2, y: 1.35 };
/** Where the lamp is, for the glow around it. */
export const lampPosition = (): readonly [number, number, number] => [
  HOUSE.x + LAMP.x,
  groundAt(HOUSE.x, HOUSE.z) - 0.7 + LAMP.y + 0.875,
  HOUSE.z - 7,
];

const ROW = 0.7;
const ROWS_IN_BED = 6;
const BED = ROW * ROWS_IN_BED + 0.95;
/** The rows run slightly to the right, so they meet beside the farmhouse and not in the middle. */
const LEAN = 0.1;
const CREST = 90;
const EYE = 3.2;
const FOCAL = 1200;

/** Flowers, bed after bed. Each entry is petal, darker petal, eye. */
const BEDS: ReadonlyArray<readonly [string, string, string]> = [
  ["#f7c948", "#eda92a", "#8a4b1c"],
  ["#f6efe0", "#e2d3b8", "#f0b429"],
  ["#e4502f", "#c23a22", "#f5c04a"],
  ["#f59a4e", "#e57d2f", "#7d3f1d"],
  ["#8b9cec", "#6b7dd6", "#f7d877"],
  ["#f9d9c4", "#f0b99b", "#d9732f"],
  ["#3f55b8", "#2f4296", "#f3c96a"],
  ["#f47c5d", "#de5f41", "#f9d98a"],
  ["#fbe89a", "#f2d469", "#c77a26"],
  ["#a9cdf2", "#82b2e4", "#f6cf62"],
];
const LEAVES = ["#4d7a35", "#5d8c3c", "#3b6430", "#6f9b45", "#2f5229"] as const;
const SOIL = ["#7a5a3e", "#8b6a49", "#694c34", "#9a7a56"] as const;

/** A small, repeatable random number generator (mulberry32). */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const hill = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) =>
  Math.exp(-(((x - cx) / rx) ** 2) - ((z - cz) / rz) ** 2);
/** A wandering line, for the ridges. */
const wander = (x: number, seed: number) =>
  Math.sin(x * 1.0 + seed) * 0.5 +
  Math.sin(x * 2.3 + seed * 2.1) * 0.27 +
  Math.sin(x * 4.9 + seed * 3.7) * 0.13 +
  Math.sin(x * 10.7 + seed * 5.3) * 0.06;

/** The height of the ground. */
export function groundAt(x: number, z: number): number {
  const near =
    (0.4 * Math.sin(z * 0.082 + x * 0.03 + 0.4) + 0.26 * Math.sin(x * 0.06 - z * 0.028)) * smooth(8, 34, z) +
    (1.15 + 0.75 * Math.sin(x * 0.034 + 0.9) + 0.3 * Math.sin(x * 0.09 + 2.2)) * smooth(36, CREST, z);
  const valley = -17 * smooth(CREST + 2, 168, z);
  const middle =
    31 * hill(x, z, -118, 330, 150, 105) +
    30.5 * hill(x, z, 84, 318, 105, 92) +
    41 * hill(x, z, 268, 470, 150, 130) +
    20 * hill(x, z, -330, 470, 170, 120);
  const slope = x / Math.max(z, 1);
  const far =
    (34 + 17 * wander(slope * 5.2, 1.7) - 16 * hill(slope, 0, 0.13, 0, 0.2, 1)) * smooth(560, 860, z) +
    (70 + 46 * wander(slope * 3.6, 4.4) - 40 * hill(slope, 0, 0.12, 0, 0.22, 1)) * smooth(1150, 1750, z) +
    (96 + 64 * wander(slope * 2.7, 8.9) + 34 * hill(slope, 0, -0.42, 0, 0.3, 1)) * smooth(2300, 3300, z);
  return near + valley + middle + far;
}

function normalAt(x: number, z: number): [number, number, number] {
  const step = Math.max(0.4, z * 0.012);
  const dx = (groundAt(x + step, z) - groundAt(x - step, z)) / (2 * step);
  const dz = (groundAt(x, z + step) - groundAt(x, z - step)) / (2 * step);
  const length = Math.hypot(dx, 1, dz);
  return [-dx / length, 1 / length, -dz / length];
}

const bedAt = (x: number, z: number) => Math.floor((x - LEAN * z + 2.2) / BED);
const flowersOf = (bed: number) => BEDS[((bed % BEDS.length) + BEDS.length) % BEDS.length]!;

/** What grows on the hills: strips of flowers, grass and hay. A repeated letter is a wider strip. */
const PATCHES = [
  { x: -118, z: 330, turn: 1.02, width: 4.6, strips: "ggyyWgrrcggwwgoygggbbkggWoogghhg" },
  { x: 84, z: 318, turn: -0.62, width: 4.4, strips: "gwwggrrcygggbbkgghhggcoWggywwgg" },
  { x: 268, z: 470, turn: 0.42, width: 7, strips: "gghhgyWgrrggwbkggoogghhgycg" },
  { x: -330, z: 470, turn: -0.3, width: 7.5, strips: "ggbbghhggyWggwwgrcgghhgg" },
] as const;
const STRIPS: Record<string, readonly [string, string]> = {
  g: ["#6f9a44", "#5a8738"],
  h: ["#d9c274", "#c8ab58"],
  y: ["#f7c948", "#efb236"],
  w: ["#f6efe0", "#e6d9c0"],
  W: ["#fbe89a", "#f4d878"],
  r: ["#e4502f", "#cb4026"],
  o: ["#f59a4e", "#ea8537"],
  b: ["#8b9cec", "#7082da"],
  c: ["#f47c5d", "#e66a4b"],
  k: ["#3f55b8", "#34489f"],
};
const FOREST = ["#3f6638", "#4c7540", "#355a33", "#5a8145"] as const;

function plantedAt(x: number, z: number, roll: number): string {
  if (z > 640) return FOREST[Math.floor(roll * FOREST.length)]!;
  let nearest: (typeof PATCHES)[number] = PATCHES[0];
  let best = Infinity;
  for (const patch of PATCHES) {
    const distance = Math.hypot((x - patch.x) / 1.2, z - patch.z);
    if (distance < best) {
      best = distance;
      nearest = patch;
    }
  }
  const across = (x - nearest.x) * Math.cos(nearest.turn) + (z - nearest.z) * Math.sin(nearest.turn) + 400;
  const strip = nearest.strips[Math.floor(across / nearest.width) % nearest.strips.length]!;
  // The edges of the farm are woods.
  if (best > 175) return FOREST[Math.floor(roll * FOREST.length)]!;
  return STRIPS[strip]![roll > 0.55 ? 1 : 0];
}

export function buildField({ spread, density }: FieldOptions): Field {
  const roll = random(20261224);
  let capacity = 60000;
  let bytes = new ArrayBuffer(capacity * SQUARE_BYTES);
  let floats = new Float32Array(bytes);
  let octets = new Uint8Array(bytes);
  let count = 0;
  const colours = new Map<string, readonly [number, number, number]>();
  const colourOf = (hex: string) => {
    let value = colours.get(hex);
    if (!value) colours.set(hex, (value = linear(hex)));
    return value;
  };

  type Square = {
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    /** How far it is from the middle of its flower once that is open. */
    dx?: number;
    dy?: number;
    colour: string;
    /** Lighter or darker than its colour. */
    tone?: number;
    /** Light passing through it when the sun is behind it. Petals are above one half. */
    through?: number;
    /** When its flower opens, from first (0) to last (1). */
    delay?: number;
    sway?: number;
    /** Open sky above it (1) or deep between the leaves (0). */
    sky?: number;
    /** How much of the first low sunlight reaches it. */
    reach?: number;
    kind?: SquareKind;
    /** Green while the flower is shut. */
    bud?: number;
    nx?: number;
    nz?: number;
  };
  const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
  const put = (square: Square) => {
    if (count === capacity) {
      capacity *= 2;
      const larger = new ArrayBuffer(capacity * SQUARE_BYTES);
      new Uint8Array(larger).set(octets);
      bytes = larger;
      floats = new Float32Array(bytes);
      octets = new Uint8Array(bytes);
    }
    const f = (count * SQUARE_BYTES) / 4;
    const o = count * SQUARE_BYTES;
    floats[f] = square.x;
    floats[f + 1] = square.y;
    floats[f + 2] = square.z;
    floats[f + 3] = square.w;
    floats[f + 4] = square.h;
    floats[f + 5] = square.dx ?? 0;
    floats[f + 6] = square.dy ?? 0;
    const [r, g, b] = colourOf(square.colour);
    const tone = square.tone ?? 1;
    // Square roots keep the dark colours apart in eight bits; the shader squares them again.
    octets[o + 28] = byte(Math.sqrt(r * tone));
    octets[o + 29] = byte(Math.sqrt(g * tone));
    octets[o + 30] = byte(Math.sqrt(b * tone));
    octets[o + 31] = byte(square.through ?? 0);
    octets[o + 32] = byte(square.delay ?? 0);
    octets[o + 33] = byte(square.sway ?? 0);
    octets[o + 34] = byte(square.sky ?? 1);
    octets[o + 35] = byte(square.reach ?? 1);
    octets[o + 36] = square.kind ?? SquareKind.plain;
    octets[o + 37] = byte(square.bud ?? 0);
    octets[o + 38] = byte((square.nx ?? 0) * 0.5 + 0.5);
    octets[o + 39] = byte((square.nz ?? 0) * 0.5 + 0.5);
    count++;
  };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)]!;

  /* ---- The field in front, plant by plant, along the rows ---- */

  const flower = (
    x: number,
    y: number,
    z: number,
    size: number,
    kind: readonly [string, string, string],
    detail: 2 | 1 | 0,
    delay: number,
  ) => {
    const radius = size / 2;
    const tone = 0.9 + roll() * 0.2;
    if (detail === 0) {
      const wide = size * (0.62 + roll() * 0.2);
      put({ x, y, z, w: wide, h: wide, colour: kind[0], tone, through: 0.8, delay, sway: 1, bud: 0.5 });
      put({
        x: x + size * 0.12,
        y: y - size * 0.2,
        z: z - 0.01,
        w: wide * 0.5,
        h: wide * 0.5,
        colour: kind[1],
        tone,
        through: 0.8,
        delay,
        sway: 1,
        bud: 0.5,
      });
      return;
    }
    const side = radius * MARK_SQUARE * (detail === 2 ? 1.12 : 1.3);
    MARK_SQUARES.forEach(([dx, dy], index) => {
      put({
        x,
        y,
        z: z - 0.002 * index,
        w: side,
        h: side,
        dx: dx * radius,
        dy: dy * radius,
        // The squares at the bottom of the ring are in the shade of the ones above.
        colour: dy < -0.3 ? kind[1] : kind[0],
        tone: tone * (1 + dy * 0.09) * (0.96 + roll() * 0.08),
        through: 0.85,
        delay,
        sway: 1,
        bud: 0.62,
      });
    });
    put({
      x,
      y,
      z: z - 0.03,
      w: radius * 0.44,
      h: radius * 0.44,
      colour: kind[2],
      tone: 0.95 + roll() * 0.1,
      through: 0.6,
      delay,
      sway: 1,
      kind: SquareKind.eye,
    });
  };

  const plant = (x: number, z: number, bed: number, detail: 2 | 1 | 0) => {
    const base = groundAt(x, z);
    const kind = flowersOf(bed);
    const heads = detail === 2 ? 2 + Math.floor(roll() * 2) : roll() < 0.62 ? 2 : 1;
    // Leaves: a loose stack of green squares, darker near the ground.
    const leaves = detail === 2 ? 20 : detail === 1 ? 6 : 2;
    for (let i = 0; i < leaves; i++) {
      const up = roll();
      const size = detail === 2 ? 0.03 + roll() ** 2 * 0.1 : detail === 1 ? 0.07 + roll() * 0.13 : 0.2 + roll() * 0.14;
      put({
        x: x + (roll() - 0.5) * 0.5,
        y: base + 0.06 + up * 0.5,
        z: z + (roll() - 0.5) * 0.3 + 0.05,
        w: size,
        h: size * (detail === 0 ? 1.1 : 1),
        colour: pick(LEAVES),
        tone: 0.55 + up * 0.55 + roll() * 0.15,
        through: 0.32,
        sway: up * 0.5,
        sky: 0.25 + up * 0.6,
        reach: 0.08 + up * 0.35,
      });
    }
    for (let i = 0; i < heads; i++) {
      const height = 0.56 + roll() * 0.34;
      const hx = x + (roll() - 0.5) * 0.42;
      const hz = z + (roll() - 0.5) * 0.26;
      const size = 0.17 + roll() * 0.075;
      const delay = roll();
      if (detail === 2)
        put({
          x: hx,
          y: base + height / 2,
          z: hz + 0.02,
          w: 0.017,
          h: height,
          colour: "#5a8a3c",
          through: 0.3,
          sway: 0.55,
          sky: 0.55,
          reach: 0.3,
        });
      flower(hx, base + height, hz, size, kind, detail, delay);
    }
  };

  const reach = spread * 1.12;
  for (let row = Math.floor((-reach * CREST - LEAN * CREST) / ROW) - 40; ; row++) {
    const bed = Math.floor((row * ROW) / BED);
    const inBed = row * ROW - bed * BED;
    const start = bed * BED + inBed - 2.2;
    if (start > reach * CREST + 14) break;
    if (inBed > ROW * ROWS_IN_BED - 0.35) continue;
    for (let z = 5.2 + roll() * 0.4; z < CREST + 3;) {
      const step = z < 26 ? 0.34 : z < 50 ? 0.42 : 0.56;
      z += (step * (0.75 + roll() * 0.5)) / density;
      const x = start + LEAN * z + (roll() - 0.5) * 0.12;
      if (Math.abs(x) > reach * z + 1.5) continue;
      plant(x, z, bed, z < 17 ? 2 : z < 34 ? 1 : 0);
    }
  }

  // Bare soil on the paths between the beds.
  for (let bed = Math.floor((-reach * CREST - LEAN * CREST) / BED) - 2; ; bed++) {
    const start = bed * BED - 2.2 - 0.62;
    if (start > reach * CREST + 14) break;
    for (let z = 4; z < CREST; z += (0.012 + z * 0.0016) / density) {
      const x = start + LEAN * z + (roll() - 0.5) * 1.25;
      if (Math.abs(x) > reach * z + 1) continue;
      const size = (0.03 + roll() * 0.07) * (0.8 + z * 0.028);
      const grass = roll() < 0.16;
      put({
        x,
        y: groundAt(x, z) + size * 0.2,
        z,
        w: size * (1 + roll()),
        h: size * 0.6,
        colour: grass ? pick(LEAVES) : pick(SOIL),
        tone: 0.75 + roll() * 0.4,
        sky: 0.62,
        reach: 0.12,
      });
    }
  }

  // The edge of the field, right at the visitor's feet: every colour, one flower at a time. The
  // camera only sees these once it kneels, and then they are the frame of the page.
  const edge = (across: number, from: number, to: number, size: number, low: number, high: number) => {
    const total = Math.max(3, Math.round(across * spread * density));
    for (let i = 0; i < total; i++) {
      const slope = (((i + 0.5 + (roll() - 0.5) * 0.7) / total) * 2 - 1) * spread * 1.06;
      const side = Math.min(1, Math.abs(slope) / spread);
      const z = from + roll() * (to - from);
      const head = low + (high - low) * (0.25 + 0.5 * side ** 1.5 + 0.35 * roll());
      const x = slope * z;
      const stem = { x, z: z + 0.02, through: 0.3, sway: 0.5, sky: 0.95, reach: 0.35 };
      put({ ...stem, y: head / 2, w: 0.016, h: head, colour: "#5a8a3c" });
      for (let leaf = 0; leaf < 7; leaf++) {
        const up = roll();
        const width = 0.02 + roll() * 0.045;
        put({
          ...stem,
          x: x + (roll() < 0.5 ? -1 : 1) * (0.012 + roll() * 0.06),
          y: head * (0.25 + up * 0.55),
          z: z + 0.01 * leaf,
          w: width,
          h: width * (0.8 + roll() * 0.9),
          colour: pick(LEAVES),
          tone: 0.75 + up * 0.4,
        });
      }
      flower(x, head, z, size * (0.88 + roll() * 0.24), BEDS[(i * 3 + Math.round(from)) % BEDS.length]!, 2, roll());
    }
  };
  edge(48, 4, 5, 0.19, 0.5, 0.74);
  edge(28, 3.1, 3.7, 0.2, 0.52, 0.8);
  edge(15, 2.4, 2.8, 0.21, 0.56, 0.86);

  /* ---- The hills, as dabs of what grows there. Only what can be seen from the field. ---- */

  const columns = Math.round(820 * reach * density);
  for (let column = 0; column < columns; column++) {
    let highest = -Infinity;
    let z = CREST + 6;
    const slope = ((column + roll()) / columns) * 2 * reach - reach;
    const columnWidth = (2 * reach * FOCAL) / columns;
    while (z < 3600) {
      const next = z * 1.012;
      const seen = ((groundAt(slope * next, next) - EYE) * FOCAL) / next;
      if (seen > highest) {
        const rise = highest === -Infinity ? 0 : seen - highest;
        highest = seen;
        const dab = z < 640 ? 3.1 : 2.6;
        const wanted = (rise * columnWidth * (z < 640 ? 3.4 : 1.5)) / (dab * dab);
        for (let i = Math.floor(wanted + roll()); i > 0; i--) {
          const dz = z + (next - z) * roll();
          const dx = (slope + ((roll() - 0.5) * 2 * reach) / columns) * dz;
          const [nx, , nz] = normalAt(dx, dz);
          const size = ((dab * (0.65 + roll() * 0.7)) / FOCAL) * dz;
          const colour = plantedAt(dx, dz, roll());
          put({
            x: dx,
            y: groundAt(dx, dz) + size * 0.3,
            z: dz,
            w: size,
            h: size,
            colour,
            tone: 0.82 + roll() * 0.36,
            through: 0.15,
            sky: 0.95,
            reach: 1,
            nx,
            nz,
          });
        }
      }
      z = next;
    }
  }

  /* ---- Trees ---- */

  const tree = (x: number, z: number, height: number, width: number, tall: boolean) => {
    const base = groundAt(x, z);
    const dab = Math.max(0.5, (2.9 / FOCAL) * z);
    const dabs = Math.round(((height * width) / (dab * dab)) * 3.4);
    for (let i = 0; i < dabs; i++) {
      const up = roll();
      // A poplar is a flame, a maple is a cloud.
      const profile = tall
        ? Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + up * 0.92)), 0.7)
        : Math.sqrt(Math.max(0, 1 - (2 * up - 1) ** 2));
      const angle = roll() * Math.PI * 2;
      const out = Math.sqrt(roll());
      const nx = Math.cos(angle) * out;
      const nz = Math.sin(angle) * out;
      const size = dab * (0.7 + roll() * 0.75);
      put({
        x: x + nx * profile * width * 0.5,
        y: base + (tall ? 0.06 : 0.22) * height + up * height * (tall ? 0.94 : 0.78),
        z: z + nz * profile * width * 0.5,
        w: size,
        h: size * (tall ? 1.35 : 1),
        colour: pick(["#40663a", "#4f7a40", "#345632", "#618a46"]),
        tone: 0.7 + up * 0.4,
        through: 0.35,
        sway: tall ? 0.12 : 0,
        sky: 0.55 + up * 0.45,
        reach: 0.7,
        nx: nx * 0.9,
        nz: nz * 0.9,
      });
    }
    put({
      x,
      y: base + height * 0.12,
      z: z + 0.1,
      w: Math.max(0.5, width * 0.08),
      h: height * 0.26,
      colour: "#4a3c30",
      sky: 0.5,
    });
  };

  // A maple is several crowns that have grown into each other.
  const maple = (x: number, z: number, height: number) => {
    const crowns = 3 + Math.floor(roll() * 3);
    for (let i = 0; i < crowns; i++) {
      const part = i / (crowns - 1) - 0.5;
      const tall = height * (0.62 + roll() * 0.38) * (1 - Math.abs(part) * 0.5);
      tree(
        x + part * height * (0.95 + roll() * 0.4),
        z + (roll() - 0.5) * 3,
        tall,
        tall * (0.72 + roll() * 0.3),
        false,
      );
    }
  };
  const copse = (x: number, z: number, length: number, height: number, trees: number) => {
    for (let i = 0; i < trees; i++)
      maple(x + (i / trees) * length + roll() * 4, z + (roll() - 0.5) * 9, height * (0.55 + roll() * 0.55));
  };

  const house = HOUSE;
  let poplar = house.x + 15;
  for (let i = 0; i < 9; i++) {
    tree(poplar, house.z + 5 + i * 3.2, (i === 0 ? 20 : 15) + roll() * 6 - i * 0.4, 3.7 + roll() * 1.1, true);
    poplar += 3.6 + roll() * 2.2;
  }
  maple(house.x - 12.5, house.z + 10, 11);
  maple(house.x - 27, house.z + 18, 8);
  copse(-232, 352, 46, 12, 5);
  copse(-150, 346, 20, 8, 2);
  copse(-104, 340, 52, 11, 5);
  copse(-22, 352, 18, 8, 2);
  copse(168, 452, 60, 13, 6);
  copse(262, 474, 90, 14, 7);
  copse(-420, 500, 120, 14, 7);
  copse(400, 500, 90, 14, 6);

  /* ---- The farmhouse and its barn, seen from the front, so squares and oblongs are enough ---- */

  const wall = (x: number, y: number, w: number, h: number, colour: string, depth = 0, more: Partial<Square> = {}) => {
    const base = groundAt(house.x, house.z) - 0.7;
    put({
      x: house.x + x,
      y: base + y + h / 2,
      z: house.z - 6 - depth,
      w,
      h,
      colour,
      sky: 0.95,
      reach: 0.55,
      nz: -0.6,
      ...more,
    });
  };
  // Stepped gables, so that the roofs belong to the same world as the flowers.
  wall(0, 0, 11.5, 5, "#f4ede0");
  for (let i = 0; i < 5; i++) wall(0, 4.9 + i * 0.8, 12.9 - i * 1.5, 0.84, i ? "#5c6b86" : "#4d5b75", 0.1);
  wall(3.4, 8.2, 1, 1.9, "#a4533c", 0.2);
  wall(-5.9, 0, 5.2, 3.5, "#e9dfcd", -0.4);
  for (let i = 0; i < 3; i++) wall(-6.1, 3.4 + i * 0.62, 6 - i * 1.3, 0.66, "#5c6b86", -0.3);
  wall(0.1, 0, 1.3, 2.6, "#7b4a36", 0.3);
  for (const x of [-3.9, 4]) wall(x, 1.35, 1.5, 1.7, "#7f93ad", 0.3);
  // The one lamp that is on: somebody is up early.
  wall(LAMP.x, LAMP.y, 1.55, 1.75, "#ffc46b", 0.4, { kind: SquareKind.lamp });
  wall(-18.5, 0, 9.5, 5.6, "#a8452f", -9);
  for (let i = 0; i < 4; i++) wall(-18.5, 5.5 + i * 0.85, 10.8 - i * 2, 0.9, "#6b4a44", -8.9);
  wall(-18.5, 0, 3, 3.4, "#f1e6d4", -8.8);

  /* ---- The ground under all of it, so that no gap ever shows the sky ---- */

  const across = Math.round(120 + 90 * spread);
  const along = 230;
  const ground = new ArrayBuffer((across + 1) * (along + 1) * GROUND_BYTES);
  const groundFloats = new Float32Array(ground);
  const groundOctets = new Uint8Array(ground);
  let corner = 0;
  for (let j = 0; j <= along; j++) {
    const z = 0.6 * Math.pow(4200 / 0.6, j / along);
    for (let i = 0; i <= across; i++) {
      const x = ((i / across) * 2 - 1) * (reach * 1.25) * (z + 1.2);
      const [nx, ny, nz] = normalAt(x, z);
      const f = (corner * GROUND_BYTES) / 4;
      groundFloats[f] = x;
      groundFloats[f + 1] = groundAt(x, z) - (z > CREST ? z * 0.0016 : 0);
      groundFloats[f + 2] = z;
      groundFloats[f + 3] = nx;
      groundFloats[f + 4] = ny;
      groundFloats[f + 5] = nz;
      const inField = z < CREST + 10;
      const path = x - LEAN * z + 2.2 - bedAt(x, z) * BED > BED - 1.15;
      const hex = inField ? (path ? "#6d5039" : "#2c4326") : plantedAt(x, z, 0.2);
      const [r, g, b] = colourOf(hex);
      const tone = inField ? (path ? 0.9 : 0.75) : 0.72;
      groundOctets[corner * GROUND_BYTES + 24] = byte(Math.sqrt(r * tone));
      groundOctets[corner * GROUND_BYTES + 25] = byte(Math.sqrt(g * tone));
      groundOctets[corner * GROUND_BYTES + 26] = byte(Math.sqrt(b * tone));
      groundOctets[corner * GROUND_BYTES + 27] = 255;
      corner++;
    }
  }
  const triangles = new Uint32Array(across * along * 6);
  let t = 0;
  for (let j = 0; j < along; j++)
    for (let i = 0; i < across; i++) {
      const a = j * (across + 1) + i;
      const b = a + across + 1;
      triangles.set([a, b, a + 1, a + 1, b, b + 1], t);
      t += 6;
    }

  return { squares: bytes.slice(0, count * SQUARE_BYTES), squareCount: count, ground, triangles };
}
