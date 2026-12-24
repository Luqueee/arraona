import { HALF, type StreetWay } from "@arraona/shared";

const BIN = 16;
const BINS = Math.ceil((2 * HALF) / BIN);
const NOT_DRIVEN = /^(footway|path|steps|cycleway|pedestrian|corridor|track|bridleway)$/;
/** Two ways this much out of line make a junction, where tyres follow no lane. */
const CROSSING_SINE = 0.35;

/** Where a point lies across the traffic lanes of the nearest street. */
export class Lanes {
  /** Result of the last `locate`: lane coordinate (n + 0.5 is the middle of lane n) and how far to trust it, 0-1. */
  u = 0;
  weight = 0;

  private bins: number[][] = Array.from({ length: BINS * BINS }, () => []);
  /** Per segment: ax, an, unit dx, unit dn, length, carriageway width, lanes. */
  private segments: number[] = [];

  constructor(ways: readonly StreetWay[]) {
    // Opposite digitising directions would mirror the lane coordinate between two pieces of one street, so all
    // segments face the half plane whose edge is furthest from the usual street directions.
    let c = 0;
    let s = 0;
    const each = (visit: (ax: number, an: number, bx: number, bn: number, way: StreetWay) => void) => {
      for (const way of ways) {
        if (NOT_DRIVEN.test(way.highway)) continue;
        for (let i = 0; i + 3 < way.path.length; i += 2) {
          visit(way.path[i]!, -way.path[i + 1]!, way.path[i + 2]!, -way.path[i + 3]!, way);
        }
      }
    };
    each((ax, an, bx, bn) => {
      const angle = Math.atan2(bn - an, bx - ax) * 4;
      const length = Math.hypot(bx - ax, bn - an);
      c += Math.cos(angle) * length;
      s += Math.sin(angle) * length;
    });
    const forward = Math.atan2(s, c) / 4 + Math.PI / 4;
    const fx = Math.cos(forward);
    const fn = Math.sin(forward);

    each((ax, an, bx, bn, way) => {
      const length = Math.hypot(bx - ax, bn - an);
      if (length < 0.05) return;
      const flip = (bx - ax) * fx + (bn - an) * fn < 0;
      const sx = flip ? bx : ax;
      const sn = flip ? bn : an;
      const dx = ((bx - ax) / length) * (flip ? -1 : 1);
      const dn = ((bn - an) / length) * (flip ? -1 : 1);
      const id = this.segments.length;
      this.segments.push(sx, sn, dx, dn, length, Math.max(2.5, way.width), Math.max(1, way.lanes));
      const reach = way.width / 2 + 3;
      const c0 = binOf(Math.min(ax, bx) - reach);
      const c1 = binOf(Math.max(ax, bx) + reach);
      const r1 = binOf(Math.max(an, bn) + reach);
      for (let r = binOf(Math.min(an, bn) - reach); r <= r1; r++) {
        for (let q = c0; q <= c1; q++) this.bins[r * BINS + q]!.push(id);
      }
    });
  }

  locate(x: number, n: number): void {
    const list = this.bins[binOf(n) * BINS + binOf(x)]!;
    const g = this.segments;
    let best = Infinity;
    let id = -1;
    let across = 0;
    for (const k of list) {
      const rx = x - g[k]!;
      const rn = n - g[k + 1]!;
      const along = rx * g[k + 2]! + rn * g[k + 3]!;
      const over = Math.max(0, -along, along - g[k + 4]!);
      const side = rx * g[k + 3]! - rn * g[k + 2]!;
      const d = Math.hypot(over, side);
      if (d < best) {
        best = d;
        id = k;
        across = side;
      }
    }
    this.weight = 0;
    if (id < 0) return;
    const width = g[id + 5]!;
    const lanes = g[id + 6]!;
    this.u = (across / width + 0.5) * lanes;
    let weight = Math.min(1, Math.max(0, width / 2 + 0.4 - Math.abs(across)) / 0.6);
    for (const k of list) {
      const turn = Math.abs(g[k + 2]! * g[id + 3]! - g[k + 3]! * g[id + 2]!);
      if (turn < CROSSING_SINE) continue;
      const rx = x - g[k]!;
      const rn = n - g[k + 1]!;
      const along = rx * g[k + 2]! + rn * g[k + 3]!;
      const over = Math.max(0, -along, along - g[k + 4]!);
      const d = Math.hypot(over, rx * g[k + 3]! - rn * g[k + 2]!) - g[k + 5]! / 2;
      weight = Math.min(weight, Math.max(0, d / 5));
    }
    this.weight = weight;
  }
}

const binOf = (v: number) => Math.min(BINS - 1, Math.max(0, Math.floor((v + HALF) / BIN)));
