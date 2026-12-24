/**
 * The moving picture behind and in front of the page: two canvases that follow a moment of the
 * day. It draws only when something changes. After a scroll or a move of the pointer there are a
 * few seconds of wind, and then it is still again.
 */

import type { Moment } from "../day";
import type { Field, FieldOptions } from "./field";
import { lightAt, type Light } from "./light";
import { createPace } from "./pace";
import { createFarmRenderer, createSkyRenderer, type Renderer, type View } from "./renderer";

export type Landscape = {
  /** Moves towards a moment, or is there at once. */
  goTo: (moment: Moment, atOnce?: boolean) => void;
  /** Starts a few seconds of wind. */
  stir: () => void;
  resize: () => void;
  dispose: () => void;
};

type Options = {
  sky: HTMLCanvasElement;
  farm: HTMLCanvasElement;
  /** For people who asked for less movement: no wind, and no gliding after the scroll. */
  still: boolean;
  /** The farm is planted and on the canvas. */
  onReady: () => void;
  /** It can't be drawn here, or not quickly enough. Nothing is drawn after this. */
  onFail: () => void;
};

/** Seconds of wind after the last movement. It has to stay under five without a way to stop it. */
const WIND = 3.5;
/** Above this many pixels, the picture is drawn a little coarser instead of slower. */
const MOST_PIXELS = 5_600_000;
/** Each time the frames come too slowly there is this much less detail, down to a limit. */
const COARSER = 0.7;
const COARSEST = 0.45;

const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

/** How the scene sits in a window: a phone sees a narrower piece of the same farm. */
function framing(width: number, height: number) {
  const aspect = width / Math.max(1, height);
  const upright = between(0, (1.33 - aspect) / 0.87, 1);
  const focal = height * (1.333 - 0.5 * upright);
  const centre = width * (0.5 - 0.15 * upright);
  return { focal, centre, spread: Math.max(centre, width - centre) / focal };
}

/** How far the hills beside the words rise above the horizon, as a part of the window's height. */
export const hillsIn = (width: number, height: number) => (0.0775 * framing(width, height).focal) / height;

/** Plants the farm in a worker, or on the page's own thread in a browser that can't start one. */
function plant(options: FieldOptions): { field: Promise<Field>; stop: () => void } {
  const here = () => import("./field").then(({ buildField }) => buildField(options));
  let worker: Worker;
  try {
    worker = new Worker(new URL("./field.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return { field: here(), stop: () => {} };
  }
  return {
    field: new Promise((resolve) => {
      worker.onmessage = ({ data }: MessageEvent<Field>) => {
        worker.terminate();
        resolve(data);
      };
      worker.onerror = () => {
        worker.terminate();
        resolve(here());
      };
      worker.postMessage(options);
    }),
    stop: () => worker.terminate(),
  };
}

export function startLandscape({ sky, farm, still, onReady, onFail }: Options): Landscape | null {
  let width = 0;
  let height = 0;
  let ratio = 1;
  let detail = 1;
  const measure = () => {
    width = sky.clientWidth;
    height = sky.clientHeight;
    ratio = Math.min(globalThis.devicePixelRatio || 1, 2, Math.sqrt(MOST_PIXELS / Math.max(1, width * height)));
    ratio *= detail;
  };
  measure();

  // Without a graphics card the browser would draw this at a frame or two a second.
  const graphicsCard = { failIfMajorPerformanceCaveat: true };
  // Squares have straight edges, so a sharp screen doesn't need them smoothed.
  const skyContext = sky.getContext("webgl2", { ...graphicsCard, alpha: false, antialias: false, depth: false });
  const farmContext = farm.getContext("webgl2", { ...graphicsCard, alpha: true, antialias: ratio < 1.5 });
  if (!skyContext || !farmContext) return null;

  type Drawing = Renderer<[light: Light, view: View]>;
  let skyRenderer: Drawing | null = null;
  let farmRenderer: Drawing | null = null;
  let planted = { spread: 0, stop: () => {} };
  let gone = false;

  let target: Moment = { hour: 5, eye: 3.2, horizon: 0.7 };
  let shown: Moment = target;
  let asked = 0;
  let before = 0;
  let wind = 0;
  let breeze = 0;
  let windUntil = 0;
  let flowing = false;
  let pace = createPace();

  const ask = () => {
    if (!asked && !gone) asked = requestAnimationFrame(frame);
  };

  function frame(now: number) {
    asked = 0;
    const elapsed = now - before;
    before = now;
    const seconds = Math.min(0.05, Math.max(0, elapsed / 1000));
    if (flowing && farmRenderer) {
      const verdict = pace(elapsed);
      if (verdict === "coarser") {
        detail *= COARSER;
        measure();
      }
      if (verdict === "stop" || detail < COARSEST) {
        dispose();
        onFail();
        return;
      }
    }

    const part = still ? 1 : 1 - Math.exp(-seconds * 14);
    const step = (from: number, to: number, close: number) =>
      Math.abs(to - from) < close ? to : from + (to - from) * part;
    shown = {
      hour: step(shown.hour, target.hour, 0.0008),
      eye: step(shown.eye, target.eye, 0.002),
      horizon: step(shown.horizon, target.horizon, 0.0004),
    };
    const blowing = !still && now < windUntil;
    breeze += ((blowing ? 1 : 0) - breeze) * (1 - Math.exp(-seconds * 1.4));
    if (breeze < 0.01 && !blowing) breeze = 0;
    wind += seconds;

    const light = lightAt(shown.hour);
    const { focal, centre } = framing(width, height);
    const view: View = {
      width,
      height,
      ratio,
      focal,
      centre,
      horizon: shown.horizon * height,
      eye: shown.eye,
      wind,
      breeze,
    };
    skyRenderer?.draw(light, view);
    farmRenderer?.draw(light, view);

    const moving = shown.hour !== target.hour || shown.eye !== target.eye || shown.horizon !== target.horizon;
    flowing = moving || breeze > 0 || blowing;
    if (flowing) ask();
  }

  const load = async () => {
    try {
      skyRenderer ??= createSkyRenderer(skyContext);
      ask();
      const { spread } = framing(width, height);
      planted.stop();
      const work = plant({ spread: spread * 1.04, density: spread < 0.4 ? 0.8 : 1 });
      planted = { spread, stop: work.stop };
      const field = await work.field;
      if (gone || planted.spread !== spread) return;
      farmRenderer?.dispose();
      farmRenderer = createFarmRenderer(farmContext, field);
      pace = createPace();
      ask();
      onReady();
    } catch {
      if (!gone) onFail();
    }
  };
  void load();

  // A graphics card can take its memory back. The picture is rebuilt when it returns.
  const lost = (event: Event) => event.preventDefault();
  const restored = () => {
    skyRenderer = null;
    farmRenderer = null;
    void load();
  };
  for (const canvas of [sky, farm]) canvas.addEventListener("webglcontextlost", lost);
  farm.addEventListener("webglcontextrestored", restored);

  function dispose() {
    gone = true;
    cancelAnimationFrame(asked);
    planted.stop();
    for (const canvas of [sky, farm]) canvas.removeEventListener("webglcontextlost", lost);
    farm.removeEventListener("webglcontextrestored", restored);
    skyRenderer?.dispose();
    farmRenderer?.dispose();
  }

  return {
    goTo(moment, atOnce = false) {
      target = moment;
      if (atOnce) shown = moment;
      ask();
    },
    stir() {
      if (still) return;
      windUntil = performance.now() + WIND * 1000;
      ask();
    },
    resize() {
      if (gone) return;
      measure();
      // A wider window can look past the edge of the farm.
      if (framing(width, height).spread > planted.spread * 1.03) void load();
      ask();
    },
    dispose,
  };
}
