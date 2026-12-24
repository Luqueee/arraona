import { CanvasTexture } from "three";
import { area, bicycle, bus, lettering, line, loadLettering, motorbike, wheelchair } from "./pictograms";
import { SYMBOL_CELLS, SYMBOL_KINDS, SYMBOL_SHEET, type SymbolKind, SYMBOLS } from "@arraona/engine";

type Context = CanvasRenderingContext2D;

/** Width of the shaft of an arrow and size of its head, metres. */
const SHAFT = 0.16;
const HEAD = { width: 0.62, length: 1.5 };

/** Straight on: (x, y) is the point, in metres from the middle, y towards the reader. */
function ahead(c: Context, x: number, from: number): void {
  c.fillRect(x - SHAFT / 2, -2.5 + HEAD.length - 0.05, SHAFT, from - (-2.5 + HEAD.length - 0.05));
  area(c, x, -2.5, x + HEAD.width / 2, -2.5 + HEAD.length, x - HEAD.width / 2, -2.5 + HEAD.length);
}

/** A branch that leaves the shaft at (x, y) and turns to the right, or to the left with -1. */
function aside(c: Context, x: number, y: number, side: 1 | -1): void {
  c.save();
  c.translate(x, y);
  c.scale(side, 1);
  c.beginPath();
  c.moveTo(-SHAFT / 2, 0);
  c.quadraticCurveTo(-SHAFT / 2, -1.25, 0.24, -1.5);
  c.lineTo(0.24, -2);
  c.lineTo(0.62, -1.2);
  c.lineTo(0.24, -0.62);
  c.lineTo(0.24, -1.05);
  c.quadraticCurveTo(SHAFT / 2, -0.85, SHAFT / 2, 0);
  c.fill();
  c.restore();
}

/** Letters stretched along the lane, as those who drive see them foreshortened. */
function letters(c: Context, text: string, width: number, length: number): void {
  c.save();
  c.font = lettering(100);
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  const size = c.measureText(text);
  const [w, h] = [size.actualBoundingBoxLeft + size.actualBoundingBoxRight, size.actualBoundingBoxAscent];
  c.scale((width * 0.96) / w, (length * 0.96) / h);
  c.fillText(text, (size.actualBoundingBoxLeft - size.actualBoundingBoxRight) / 2, h / 2);
  c.restore();
}

function figure(c: Context, draw: (c: Context) => void, width: number, length: number): void {
  c.save();
  c.scale(width, length);
  draw(c);
  c.restore();
}

function draw(c: Context, kind: SymbolKind): void {
  const { width, length } = SYMBOLS[kind];
  switch (kind) {
    case "through":
      return ahead(c, 0, 2.5);
    case "left":
    case "right": {
      const side = kind === "right" ? 1 : -1;
      c.fillRect(-side * 0.1 - SHAFT / 2, -0.55, SHAFT, 3.05);
      return aside(c, -side * 0.1, -0.5, side);
    }
    case "through|right":
    case "left|through": {
      const side = kind === "through|right" ? 1 : -1;
      ahead(c, -side * 0.28, 2.5);
      return aside(c, -side * 0.28, 1.3, side);
    }
    case "left|right":
      c.fillRect(-SHAFT / 2, -0.4, SHAFT, 2.9);
      aside(c, 0, -0.35, 1);
      return aside(c, 0, -0.35, -1);
    case "merge_right":
    case "merge_left": {
      const side = kind === "merge_right" ? 1 : -1;
      area(c, side * -0.45, 2.5, side * -0.27, 2.5, side * 0.2, -0.9, side * 0.02, -0.9);
      return area(c, side * 0.5, -2.5, side * 0.42, -0.6, side * -0.22, -1.1);
    }
    case "yield": {
      // A triangle that points at the reader, with its middle empty.
      const [w, l] = [width / 2, length / 2];
      c.beginPath();
      for (const [k, back] of [
        [1, 0],
        [0.62, 1],
      ] as const) {
        const [x, y] = [w * k, l * k];
        const shift = back ? -l * 0.13 : 0;
        const points = [
          [-x, -y + shift],
          [x, -y + shift],
          [0, y + shift],
        ] as const;
        for (const [i, p] of (back ? points.toReversed() : points).entries()) c[i ? "lineTo" : "moveTo"](p[0], p[1]);
        c.closePath();
      }
      return c.fill();
    }
    case "stop":
    case "bus":
    case "taxi":
      return letters(c, kind.toUpperCase(), width, length);
    case "20":
    case "30":
    case "50":
      return letters(c, kind, width, length);
    case "disabled":
      return figure(c, wheelchair, width, length);
    case "bicycle":
      return figure(c, bicycle, width, length);
    case "motorbike":
      return figure(c, motorbike, width, length);
    case "shared":
      c.save();
      c.translate(0, 0.55);
      figure(c, bicycle, 1.15, 1.6);
      c.restore();
      line(c, 0.13, -0.42, -0.85, 0, -1.35, 0.42, -0.85);
      return line(c, 0.13, -0.42, -0.45, 0, -0.95, 0.42, -0.45);
  }
}

/** White on black, for the shader of the road paint. */
export async function symbolSheet(): Promise<CanvasTexture> {
  await loadLettering();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SYMBOL_SHEET;
  const c = canvas.getContext("2d")!;
  c.fillRect(0, 0, SYMBOL_SHEET, SYMBOL_SHEET);
  c.fillStyle = c.strokeStyle = "#fff";
  for (const kind of SYMBOL_KINDS) {
    const { x, y, width, height } = SYMBOL_CELLS[kind];
    c.setTransform(width / SYMBOLS[kind].width, 0, 0, height / SYMBOLS[kind].length, x + width / 2, y + height / 2);
    draw(c, kind);
  }
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 8;
  return texture;
}
