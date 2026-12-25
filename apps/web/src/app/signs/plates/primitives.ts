import * as Engine from "@arraona/engine";

import { area, arrow, bend, car, dot, house, lettering, line, walker } from "../pictograms";

export type Context = CanvasRenderingContext2D;

export const RED = "#b3131b";
export const BLUE = "#0b4a9e";
export const WHITE = "#eef0ee";
export const BLACK = "#16171a";
export const GREY = "#7d8286";

/** Draw a figure in a translated and scaled coordinate system. */
export function inside(c: Context, x: number, y: number, ...[size, draw]: [number, (c: Context) => void]): void {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  draw(c);
  c.restore();
}

/** Text in the middle of (x, y), `size` high, narrower when it would be wider than `most`. */
export function text(
  c: Context,
  value: string,
  x: number,
  ...[y, size, most = Infinity, align = "center"]: [number, number, number?, CanvasTextAlign?]
): void {
  c.save();
  c.font = lettering(100);
  c.textAlign = align;
  c.textBaseline = "alphabetic";
  c.translate(x, y + size * 0.35);
  const k = size / 100;
  c.scale(Math.min(k, most / c.measureText(value).width), k);
  c.fillText(value, 0, 0);
  c.restore();
}

/** Fill the current plate with a colour. */
export function flood(c: Context, colour: string): void {
  c.fillStyle = colour;
  c.fillRect(-1, -1, 2, 2);
}

function slash(c: Context, colour: string, width: number, ...[reach, down = true]: [number, boolean?]): void {
  c.strokeStyle = colour;
  const r = reach * Math.SQRT1_2;
  line(c, width, -r, down ? -r : r, r, down ? r : -r);
}

/** White inside a red ring. */
export function forbidden(c: Context): void {
  flood(c, RED);
  c.fillStyle = WHITE;
  dot(c, 0, 0, 0.232);
  c.fillStyle = c.strokeStyle = BLACK;
}

/** Draw the blue mandatory-sign background. */
export function mandatory(c: Context): void {
  flood(c, BLUE);
  c.strokeStyle = WHITE;
  c.lineWidth = 0.012;
  c.beginPath();
  c.arc(0, 0, 0.284, 0, Math.PI * 2);
  c.stroke();
  c.fillStyle = WHITE;
}

/** Draw a no-parking symbol, optionally crossed twice. */
export function noParking(c: Context, radius: number, cross: boolean): void {
  c.fillStyle = RED;
  dot(c, 0, 0, radius);
  c.fillStyle = BLUE;
  dot(c, 0, 0, radius * 0.8);
  c.save();
  c.beginPath();
  c.arc(0, 0, radius * 0.84, 0, Math.PI * 2);
  c.clip();
  slash(c, RED, radius * 0.2, radius);
  if (cross) slash(c, RED, radius * 0.2, radius, false);
  c.restore();
}

/** Red triangle with a white middle; (0, 0) is the middle of the plate and the figure goes a little lower. */
export function warning(c: Context, figure: (c: Context) => void, size = 0.26): void {
  flood(c, RED);
  const { width, height } = Engine.PLATES["P-20"]!;
  c.fillStyle = WHITE;
  area(c, 0, -height / 2 + 0.115, width / 2 - 0.1, height / 2 - 0.056, -width / 2 + 0.1, height / 2 - 0.056);
  c.fillStyle = c.strokeStyle = BLACK;
  inside(c, 0, 0.085, size, figure);
}

/** Blue board with a white line along its edge. */
export function board(
  c: Context,
  width: number,
  height: number,
  ...[ground = BLUE, ink = WHITE]: [string?, string?]
): void {
  flood(c, ground);
  c.strokeStyle = ink;
  c.lineWidth = 0.012;
  c.beginPath();
  c.roundRect(-width / 2 + 0.018, -height / 2 + 0.018, width - 0.036, height - 0.036, 0.025);
  c.stroke();
  c.fillStyle = ink;
}

/** P of parking with what it is for underneath. */
export function parking(c: Context, below?: (c: Context) => void): void {
  const tall = below !== undefined;
  board(c, 0.6, tall ? 0.9 : 0.6);
  text(c, "P", 0, tall ? -0.17 : 0, tall ? 0.56 : 0.62);
  c.fillStyle = c.strokeStyle = WHITE;
  if (below) inside(c, 0, 0.25, 0.3, below);
}

/** Two lines of text, in the units of `inside`. */
export const words =
  (...lines: string[]) =>
  (c: Context) =>
    lines.forEach((l, i) => text(c, l, 0, (i - (lines.length - 1) / 2) * 0.42, 0.44, 1.7));

/** Draw an auxiliary plate with centred lines. */
export function note(c: Context, code: string, ...lines: string[]): void {
  const { width, height } = Engine.PLATES[code]!;
  board(c, width, height, WHITE, BLACK);
  const size = Math.min(0.105, (height - 0.07) / lines.length);
  lines.forEach((l, i) => text(c, l, 0, (i - (lines.length - 1) / 2) * size * 1.08, size, width - 0.07));
}

/** Draw a residential-zone plate. */
export function residential(c: Context): void {
  board(c, 0.9, 0.6);
  inside(c, 0.24, -0.02, 0.4, house);
  inside(c, -0.27, 0.02, 0.4, walker);
  inside(c, -0.04, 0.09, 0.26, walker);
  dot(c, 0.07, 0.19, 0.022);
  inside(c, 0.24, 0.18, 0.24, car);
}

/** Draw the beginning or end of a 30 zone. */
export function zone(c: Context, over: boolean): void {
  board(c, 0.6, 0.9, WHITE, over ? GREY : BLACK);
  text(c, "ZONA", 0, 0.31, 0.2, 0.46);
  c.fillStyle = over ? GREY : RED;
  dot(c, 0, -0.12, 0.25);
  c.fillStyle = WHITE;
  dot(c, 0, -0.12, 0.195);
  c.fillStyle = over ? GREY : BLACK;
  text(c, "30", 0, -0.12, 0.27);
  if (!over) return;
  c.strokeStyle = BLACK;
  for (const k of [-0.05, 0, 0.05]) line(c, 0.016, -0.24 + k, 0.36, 0.24 + k, -0.36);
}

/** Draw a permanent-driveway plate. */
export function driveway(c: Context): void {
  board(c, 0.3, 0.42, WHITE, RED);
  text(c, "GUAL", 0, -0.145, 0.085, 0.24);
  text(c, "PERMANENT", 0, 0.165, 0.06, 0.24);
  c.save();
  c.translate(0, 0.01);
  noParking(c, 0.095, false);
  c.restore();
}

export const limit = (value: string) => (c: Context) => {
  forbidden(c);
  text(c, value, 0, 0, 0.32, 0.37);
};
/** A turn that is not allowed. */
export const noTurn = (draw: (c: Context) => void) => (c: Context) => {
  forbidden(c);
  draw(c);
  c.save();
  c.beginPath();
  c.arc(0, 0, 0.24, 0, Math.PI * 2);
  c.clip();
  slash(c, RED, 0.05, 0.27);
  c.restore();
};
export const right = (c: Context) => inside(c, -0.02, 0.02, 0.44, (i) => bend(i, 0.14, 0.26));
export const mirrored = (draw: (c: Context) => void) => (c: Context) => {
  c.save();
  c.scale(-1, 1);
  draw(c);
  c.restore();
};
export const way =
  (...points: number[]) =>
  (c: Context) => {
    mandatory(c);
    c.strokeStyle = WHITE;
    arrow(c, 0.075, 0.17, ...points);
  };
