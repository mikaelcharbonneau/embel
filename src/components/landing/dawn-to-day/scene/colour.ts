import type { Rgb } from "./light";

/** Linear light as the screen wants it. */
export const display = (colour: Rgb): [number, number, number] =>
  colour.map((value) => Math.min(1, value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)) as [
    number,
    number,
    number,
  ];
