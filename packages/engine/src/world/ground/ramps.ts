import { HALF, KERB, type StreetsFile } from "@arraona/shared";
import type { Arrangement } from "./geometry/arrangement";

/** One end of a zebra crossing: the kerb and the paving behind it drop to DROPPED. */
interface Ramp {
  x: number;
  n: number;
  /** Walking direction, outwards from the carriageway. */
  dx: number;
  dn: number;
  half: number;
  /** Distance from the centre to the kerb, and how much it grows per metre across. */
  kerb: number;
  skew: number;
}

const DROPPED = 0.02;
const DEPTH = 1.2;
const FLARE = 1;
const BIN = 8;
const BINS = (2 * HALF) / BIN;

/** Height of raised ground above the terrain. */
export class Ramps {
  readonly ramps: Ramp[] = [];
  private bins: (Ramp[] | undefined)[] = new Array(BINS * BINS);

  /** cellEdges visits the edges of the arrangement near a box given in centimetres. */
  constructor(
    streets: StreetsFile,
    arrangement: Arrangement,
    cellEdges: (x0: number, n0: number, x1: number, n1: number, visit: (edge: number) => void) => void,
  ) {
    const { classes, x, n, a, b, left, right } = arrangement;
    const findKerb = (px: number, pn: number, dx: number, dn: number, from: number, to: number) => {
      let best = Infinity;
      const cx = [px + dx * from, px + dx * to];
      const cn = [pn + dn * from, pn + dn * to];
      cellEdges(Math.min(...cx), Math.min(...cn), Math.max(...cx), Math.max(...cn), (e) => {
        const ex = x[b[e]!]! - x[a[e]!]!;
        const en = n[b[e]!]! - n[a[e]!]!;
        const turn = ex * dn - en * dx;
        if (turn === 0) return;
        const [outer, inner] = turn > 0 ? [left[e]!, right[e]!] : [right[e]!, left[e]!];
        if (!classes[outer]!.raised || classes[inner]!.raised) return;
        const rx = x[a[e]!]! - px;
        const rn = n[a[e]!]! - pn;
        const s = (ex * rn - en * rx) / turn;
        const t = (dx * rn - dn * rx) / turn;
        if (t >= 0 && t <= 1 && s >= from && s <= to && s < best) best = s;
      });
      return best / 100;
    };

    for (const crossing of streets.crossings) {
      const half = crossing.width / 2;
      const reach = crossing.length / 2;
      for (const side of [1, -1]) {
        // Heading 0 faces north and grows to the left.
        const dx = -Math.sin(crossing.heading) * side;
        const dn = Math.cos(crossing.heading) * side;
        const probe = (v: number) =>
          findKerb(
            (crossing.x - dn * v) * 100,
            (-crossing.z + dx * v) * 100,
            dx,
            dn,
            Math.max(0, reach - 2) * 100,
            (reach + 2.5) * 100,
          );
        const lo = probe(-half * 0.7);
        const mid = probe(0);
        const hi = probe(half * 0.7);
        const found = [lo, mid, hi].filter(Number.isFinite);
        if (!found.length) continue;
        const skew = Number.isFinite(lo) && Number.isFinite(hi) ? (hi - lo) / (half * 1.4) : 0;
        const kerb = Number.isFinite(mid) ? mid : found.reduce((p, q) => p + q) / found.length;
        this.add({ x: crossing.x, n: -crossing.z, dx, dn, half, kerb, skew: Math.max(-1, Math.min(1, skew)) });
      }
    }
  }

  private add(r: Ramp) {
    this.ramps.push(r);
    const cx = r.x + r.dx * (r.kerb + DEPTH / 2);
    const cn = r.n + r.dn * (r.kerb + DEPTH / 2);
    const radius = Math.hypot(DEPTH, (r.half + FLARE) * (1 + Math.abs(r.skew)));
    for (let j = bin(cn - radius); j <= bin(cn + radius); j++) {
      for (let i = bin(cx - radius); i <= bin(cx + radius); i++) (this.bins[j * BINS + i] ??= []).push(r);
    }
  }

  near(x: number, n: number): boolean {
    return this.bins[bin(n) * BINS + bin(x)] !== undefined;
  }

  raise(x: number, n: number): number {
    const list = this.bins[bin(n) * BINS + bin(x)];
    if (!list) return KERB;
    let low = 0;
    for (const r of list) {
      const rx = x - r.x;
      const rn = n - r.n;
      const u = rx * r.dx + rn * r.dn;
      const v = rn * r.dx - rx * r.dn;
      if (u < 0) continue;
      const along = 1 - (u - r.kerb - r.skew * v - 0.1) / DEPTH;
      const across = 1 - (Math.abs(v) - r.half) / FLARE;
      if (along <= 0 || across <= 0) continue;
      low = Math.max(low, Math.min(1, along) * Math.min(1, across));
    }
    return KERB + (DROPPED - KERB) * low;
  }
}

const bin = (v: number) => Math.min(BINS - 1, Math.max(0, Math.floor((v + HALF) / BIN)));
