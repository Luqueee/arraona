import { existsSync } from "node:fs";
import sharp from "sharp";
import { CELL, type CellId, cellCentre, HALF } from "@arraona/shared";
import { cacheOf } from "../../cell";
import type { Crossing } from "../map";

/** The orthophoto of the ICGC as tools/world/lib/streets/sources/ortho.ts keeps it: tiles of 250 m, 10 pixels per metre. */
const PX = 10;
const TILE = 250;
const SIDE = TILE * PX;
/** Tiles across a cell and the ring of them around it. */
const WIDE = CELL / TILE + 2;

export class Photo {
  /** Rows of tiles from the north-west one, whose place in the map's grid of tiles is (column, row). */
  private tiles: (Uint8Array | null)[] = [];
  private column = 0;
  private row = 0;

  /** Loads what lies around a cell and forgets the rest. */
  async prepare(id: CellId): Promise<void> {
    const { x, z } = cellCentre(id);
    this.column = (x - HALF) / TILE - 1;
    this.row = (z - HALF) / TILE - 1;
    this.tiles = await Promise.all(
      Array.from({ length: WIDE * WIDE }, async (_, i) => {
        const path = `${cacheOf(id)}/streets_ortho/${Math.floor(i / WIDE) - 1}_${(i % WIDE) - 1}.jpg`;
        return existsSync(path) ? new Uint8Array(await sharp(path).greyscale().raw().toBuffer()) : null;
      }),
    );
  }

  /** Brightness at a point of the map, -1 where there is no photograph. */
  at(x: number, z: number): number {
    const [column, row] = [Math.floor(x / TILE), Math.floor(z / TILE)];
    const c = column - this.column;
    const tile = c >= 0 && c < WIDE ? this.tiles[(row - this.row) * WIDE + c] : null;
    if (!tile) return -1;
    return tile[Math.floor((z - row * TILE) * PX) * SIDE + Math.floor((x - column * TILE) * PX)]!;
  }
}

const STEP = 0.1;
/** Half the depth of the slice that is averaged along the bars, metres. */
const SLICE = 0.35;
/** Share of the variation across the street that has to be the one-metre rhythm of the bars, and its least contrast. */
const PAINT = { purity: 0.55, contrast: 0.1 };
/** How far from its place a zebra is looked for, and how wide one can be, metres. */
const SEARCH = 9;

/** Periods of the bars to try, metres, and their waves by the number of samples. */
const PERIODS = [0.9, 0.95, 1, 1.05, 1.1, 1.15];
const waves = new Map<number, { cos: Float64Array; sin: Float64Array }[]>();
function wavesOf(n: number): { cos: Float64Array; sin: Float64Array }[] {
  let list = waves.get(n);
  if (!list) {
    const turn = (period: number, i: number) => (2 * Math.PI * i * STEP) / period;
    list = PERIODS.map((p) => ({
      cos: Float64Array.from({ length: n }, (_, i) => Math.cos(turn(p, i))),
      sin: Float64Array.from({ length: n }, (_, i) => Math.sin(turn(p, i))),
    }));
    waves.set(n, list);
  }
  return list;
}

/** How much a slice across the street looks like the bars of a zebra. */
function rhythm(photo: Photo, x: number, z: number, ax: number, az: number, length: number): number {
  const n = Math.floor((length - 0.8) / STEP);
  if (n < 20) return 0;
  const row = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i - (n - 1) / 2) * STEP;
    for (let v = -SLICE; v <= SLICE + 0.01; v += SLICE / 2)
      row[i]! += photo.at(x + ax * u - az * v, z + az * u + ax * v) / 5;
  }
  let energy = 0;
  const wave = row.map((_, i) => {
    let sum = 0;
    let k = 0;
    for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++, k++) sum += row[j]!;
    const v = (row[i]! - sum / k) / Math.max(20, sum / k);
    energy += v * v;
    return v;
  });
  let best = 0;
  for (const { cos, sin } of wavesOf(n)) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      re += wave[i]! * cos[i]!;
      im += wave[i]! * sin[i]!;
    }
    best = Math.max(best, Math.hypot(re, im));
  }
  const contrast = (2 * best) / n;
  const purity = energy ? (2 * best * best) / (n * energy) : 0;
  return contrast > PAINT.contrast && purity > PAINT.purity ? contrast * purity : 0;
}

interface Bars {
  score: number;
  heading: number;
  from: number;
  to: number;
}

/** Bars near a zebra at some angles, looked for every `step` metres between two distances along the street. */
function barsOf(photo: Photo, c: Crossing, turns: number[], start: number, end: number, step: number): Bars | null {
  let best: Bars | null = null;
  for (const turn of turns) {
    const heading = c.heading + turn;
    const [ax, az] = [-Math.sin(heading), -Math.cos(heading)];
    const rows: { v: number; score: number }[] = [];
    for (let v = start; v <= end; v += step)
      rows.push({ v, score: rhythm(photo, c.x - az * v, c.z + ax * v, ax, az, c.length) * step });
    for (let i = 0; i < rows.length;) {
      if (!rows[i]!.score) {
        i++;
        continue;
      }
      let j = i;
      let sum = 0;
      // A tyre mark or a car's shadow may cut through the bars.
      for (let k = i, gap = 0; k < rows.length && gap * step < 0.75; k++) {
        if (rows[k]!.score) {
          j = k;
          gap = 0;
          sum += rows[k]!.score;
        } else gap++;
      }
      const [from, to] = [rows[i]!.v, rows[j]!.v];
      const middle = (from + to) / 2;
      // Most zebras lie straight across the street.
      const score = sum * (1 - Math.abs(middle) / 14) * (1 - Math.abs(turn));
      if (to - from >= 1.5 && (!best || score > best.score)) best = { score, heading, from, to };
      i = j + 1;
    }
  }
  return best;
}

/** Moves a zebra to where the photograph shows its bars and makes it as wide as they are. Null when none are seen, or not with
 * the strength asked for. */
export function measureZebra(photo: Photo, c: Crossing, least = 0): Crossing | null {
  const rough = barsOf(photo, c, [-0.2, -0.1, 0, 0.1, 0.2], -SEARCH, SEARCH, 0.5);
  if (!rough) return null;
  const turn = rough.heading - c.heading;
  const best = barsOf(photo, c, [turn - 0.05, turn, turn + 0.05], rough.from - 1.5, rough.to + 1.5, 0.25) ?? rough;
  if (best.score < least) return null;
  const middle = (best.from + best.to) / 2;
  const [ax, az] = [-Math.sin(best.heading), -Math.cos(best.heading)];
  const width = Math.min(9, Math.max(2.5, best.to - best.from + SLICE));
  return {
    x: Math.round((c.x - az * middle) * 100) / 100,
    z: Math.round((c.z + ax * middle) * 100) / 100,
    heading: Math.round(best.heading * 1000) / 1000,
    length: c.length,
    width: Math.round(width * 4) / 4,
  };
}

/** Joins what was drawn twice for one zebra. */
export function distinctZebras(list: { zebra: Crossing; measured: boolean }[]): Crossing[] {
  const out: { zebra: Crossing; measured: boolean }[] = [];
  for (const own of list.toSorted((a, b) => Number(b.measured) - Number(a.measured) || b.zebra.width - a.zebra.width)) {
    const { zebra: c } = own;
    const twice = out.some(({ zebra: o }) => {
      if (Math.abs(Math.sin(o.heading - c.heading)) > 0.5) return false;
      const [ax, az] = [-Math.sin(o.heading), -Math.cos(o.heading)];
      const [dx, dz] = [c.x - o.x, c.z - o.z];
      const along = Math.abs(dx * ax + dz * az);
      const across = Math.abs(dx * -az + dz * ax);
      return (
        across < (o.width + c.width) / 2 + (own.measured ? 0 : 7) &&
        along < (o.length + c.length) / 2 - Math.min(o.length, c.length) * 0.5
      );
    });
    if (!twice) out.push(own);
  }
  return out.map((o) => o.zebra);
}
