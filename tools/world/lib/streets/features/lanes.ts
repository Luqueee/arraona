import type { OsmWay } from "../sources/osm";
import { type Junction, junctionsOf, median, type Sample } from "../roads";

export type Lines = Map<OsmWay, Sample[]>;
export type Sign = -1 | 1;

export const sideOf = (p: Sample, sign: Sign) => (sign < 0 ? p.left : p.right);
export const lanesOf = (w: OsmWay): number => Number(w.tags.lanes ?? (w.tags.oneway === "yes" ? 1 : 2));

/** Least width traffic needs between kerbs and parked cars. */
const neededOf = (w: OsmWay): number => (w.tags.oneway === "yes" ? 3 : 5.4);

/** A strip along a kerb that traffic does not use: a row of bays or a stopping lane. */
export interface Band {
  way: OsmWay;
  sign: Sign;
  /** Consecutive samples covered. */
  run: Sample[];
  /** Depth measured from the kerb. */
  depth: number;
  /** Kerb distance along the run. */
  kerb: number[];
  /** Closed off by a continuous white line. */
  lined: boolean;
}

/** Something standing at a kerb, by distance along its way. */
export interface Obstacle {
  s: number;
  sign: Sign;
  depth: number;
  half: number;
}

/** Distance from the centreline to each edge of the space left for moving traffic, per sample. */
export interface Corridor {
  left: number[];
  right: number[];
}

/** Lane edges run straight past an obstacle for `hold` metres and then drift back at slope `taper`, gentlest first. */
const EASING = [
  { hold: 8, taper: 1 / 12 },
  { hold: 4, taper: 1 / 8 },
  { hold: 2, taper: 1 / 5 },
  { hold: 0, taper: 1 / 3 },
];

export function corridorsOf(lines: Lines, bands: Band[], obstacles: Map<OsmWay, Obstacle[]>): Map<OsmWay, Corridor> {
  const out = new Map<OsmWay, Corridor>();
  for (const [way, line] of lines) {
    const free = (sign: Sign): number[] => {
      const base = line.map((p) => sideOf(p, sign).local);
      for (const b of bands) {
        if (b.way !== way || b.sign !== sign || !b.lined) continue;
        const first = line.indexOf(b.run[0]!);
        b.run.forEach((_, i) => (base[first + i] = Math.min(base[first + i]!, b.kerb[i]! - b.depth)));
      }
      for (const o of obstacles.get(way) ?? []) {
        if (o.sign !== sign) continue;
        line.forEach((p, i) => {
          if (Math.abs(p.s - o.s) <= o.half) base[i] = Math.min(base[i]!, sideOf(p, sign).local - o.depth);
        });
      }
      return base;
    };
    const eased = (base: number[], { hold, taper }: (typeof EASING)[number]): number[] =>
      base.map((v, i) => {
        let low = v;
        for (let j = Math.max(0, i - 50); j <= Math.min(base.length - 1, i + 50); j++)
          low = Math.min(low, base[j]! + Math.max(0, Math.abs(i - j) - hold) * taper);
        return low;
      });
    const [left, right] = [free(-1), free(1)];
    // Obstacles on alternate sides are driven around: long easing on both would pinch a lane that is really open.
    const real = Math.min(
      neededOf(way),
      left.reduce((m, v, i) => Math.min(m, v + right[i]!), Infinity),
    );
    const sides = EASING.map((e) => ({ left: eased(left, e), right: eased(right, e) }));
    out.set(way, sides.find((c) => c.left.every((v, i) => v + c.right[i]! > real - 0.1)) ?? sides.at(-1)!);
  }
  return out;
}

/** Index ranges of a way between its junctions. */
export function blocksOf(line: Sample[], junctions: Junction[]): [from: number, to: number][] {
  const near = junctions.filter((j) => line.some((p) => Math.hypot(p.x - j.x, p.z - j.z) < 1));
  const out: [number, number][] = [];
  let from = -1;
  for (let i = 0; i <= line.length; i++) {
    const p = line[i];
    const free = p !== undefined && near.every((j) => Math.hypot(p.x - j.x, p.z - j.z) > j.radius + 3);
    if (free && from < 0) from = i;
    if (!free && from >= 0) {
      out.push([from, i]);
      from = -1;
    }
  }
  return out;
}

/** A kerb that steps out towards the lanes and back shows how deep the strip beside them is. */
export function stripsFromBuildOuts(lines: Lines): Band[] {
  const bands: Band[] = [];
  const junctions = junctionsOf(lines);
  for (const [way, line] of lines) {
    if (!/^(primary|secondary|tertiary|residential)$/.test(way.tags.highway!)) continue;
    for (const [from, to] of blocksOf(line, junctions)) {
      if (to - from < 18) continue;
      const block = line.slice(from, to);
      for (const sign of [-1, 1] as const) {
        const kerb = block.map((p) => sideOf(p, sign).local);
        const usual = kerb.slice().sort((a, b) => a - b)[Math.floor(kerb.length * 0.7)]!;
        const steps = kerb.filter((d) => usual - d > 1.4 && usual - d < 3.4);
        if (steps.length < 3 || steps.length > 0.6 * kerb.length) continue;
        const depth = usual - median(steps);
        const other = median(block.map((p) => sideOf(p, sign < 0 ? 1 : -1).local));
        if (usual + other - depth < neededOf(way)) continue;
        for (let a = 0; a < block.length; a++) {
          let b = a;
          while (b < block.length && Math.abs(kerb[b]! - usual) < 0.5) b++;
          if (b - a >= 6) bands.push({ way, sign, run: block.slice(a, b), depth, kerb: kerb.slice(a, b), lined: true });
          a = b;
        }
      }
    }
  }
  return bands;
}

export interface BuildOut {
  street: string;
  x: number;
  z: number;
  length: number;
  depth: number;
}

/** Stretches of kerb at least four metres long that stand out towards the lanes. */
export function buildOutsOf(lines: Lines): BuildOut[] {
  const out: BuildOut[] = [];
  const junctions = junctionsOf(lines);
  for (const [way, line] of lines)
    for (const [from, to] of blocksOf(line, junctions)) {
      if (to - from < 12) continue;
      for (const sign of [-1, 1] as const) {
        const kerb = line.slice(from, to).map((p) => sideOf(p, sign).local);
        const usual = kerb.slice().sort((a, b) => a - b)[Math.floor(kerb.length * 0.7)]!;
        for (let a = 0; a < kerb.length; a++) {
          let b = a;
          while (b < kerb.length && usual - kerb[b]! > 1.2) b++;
          if (b - a >= 4 && b - a <= 30) {
            const p = line[from + Math.floor((a + b) / 2)]!;
            const d = median(kerb.slice(a, b));
            out.push({
              street: way.tags.name ?? "",
              x: Math.round(p.x - p.tz * sign * d),
              z: Math.round(p.z + p.tx * sign * d),
              length: b - a,
              depth: Math.round((usual - d) * 10) / 10,
            });
          }
          a = b;
        }
      }
    }
  return out;
}
