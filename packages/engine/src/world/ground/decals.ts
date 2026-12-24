import { HALF, type PaintColour, type WorldData } from "@arraona/shared";
import { isSymbol, SYMBOL_CELLS, SYMBOL_SHEET, SYMBOLS } from "../../signs";
import type { Lanes } from "./lanes";
import { FINE_PER_TOP, type GroundMesh, TOPS_PER_SIDE } from "./geometry/mesh";
import type { Steps } from "@arraona/world";

/** Convex shapes laid on the ground by cutting them with the triangles underneath, so they follow it exactly. */
export interface DecalPart {
  positions: Float32Array;
  normals: Int16Array;
  uvs: Float32Array;
  /** Meaning depends on the layer, four per vertex. */
  data: Float32Array;
  indices: Uint32Array;
}

const LIFT = 0.004;
/** East, north. */
type Point = readonly [x: number, n: number];
type Surface = "road" | "asphalt" | "footway";

class Decals {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private data: number[] = [];
  private indices: number[] = [];
  private stamps: Int32Array;
  private stamp = 0;
  private poly: number[] = [];
  private spare: number[] = [];

  constructor(private mesh: GroundMesh) {
    this.stamps = new Int32Array(mesh.leafCount);
  }

  /** shape is convex and counter-clockwise. describe fills uv and data for a point of it. */
  add(
    shape: readonly Point[],
    describe: (x: number, n: number, uv: number[], data: number[]) => void,
    surface: Surface = "road",
  ): void {
    const { mesh, stamps } = this;
    let x0 = Infinity;
    let n0 = Infinity;
    let x1 = -Infinity;
    let n1 = -Infinity;
    for (const [px, pn] of shape) {
      x0 = Math.min(x0, px);
      x1 = Math.max(x1, px);
      n0 = Math.min(n0, pn);
      n1 = Math.max(n1, pn);
    }
    if (x1 < -HALF || n1 < -HALF || x0 > HALF || n0 > HALF) return;
    this.stamp++;
    const cell = (v: number) =>
      Math.min(TOPS_PER_SIDE - 1, Math.max(0, Math.floor((v + HALF - 0.006) / (FINE_PER_TOP / 2))));
    // Grid lines sit a few millimetres off whole metres; the far side needs no such slack.
    const c1 = cell(x1 + 0.012);
    const r1 = cell(n1 + 0.012);
    for (let r = cell(n0); r <= r1; r++) {
      for (let c = cell(x0); c <= c1; c++) {
        const top = mesh.top[r * TOPS_PER_SIDE + c]!;
        if (top >= 0) {
          this.cutLeaf(top, shape, describe, x0, n0, x1, n1, surface);
          continue;
        }
        for (let k = 0; k < 64; k++) {
          const leaf = mesh.blocks[~top * 64 + k]!;
          if (stamps[leaf] === this.stamp) continue;
          stamps[leaf] = this.stamp;
          this.cutLeaf(leaf, shape, describe, x0, n0, x1, n1, surface);
        }
      }
    }
  }

  private cutLeaf(
    leaf: number,
    shape: readonly Point[],
    describe: (x: number, n: number, uv: number[], data: number[]) => void,
    x0: number,
    n0: number,
    x1: number,
    n1: number,
    surface: Surface,
  ) {
    const { mesh } = this;
    const { triangles, triangleClass, classes, x, n, leafStart, leafI, leafJ, leafSize } = mesh;
    const raised = surface === "footway";
    const heights = raised ? mesh.high : mesh.low;
    const west = leafI[leaf]! / 2 - HALF;
    const south = leafJ[leaf]! / 2 - HALF;
    const size = leafSize[leaf]! / 2 + 0.02;
    if (west > x1 + 0.02 || south > n1 + 0.02 || west + size < x0 || south + size < n0) return;
    for (let t = leafStart[leaf]!; t < leafStart[leaf + 1]!; t++) {
      const cls = triangleClass[t]!;
      if (cls === 0 || classes[cls]!.raised !== raised) continue;
      const { material } = classes[cls]!;
      if (surface === "asphalt" && material !== "asphalt") continue;
      if (raised && material !== "panot" && material !== "stone" && material !== "concrete") continue;
      const a = triangles[t * 3]!;
      const b = triangles[t * 3 + 1]!;
      const c = triangles[t * 3 + 2]!;
      let poly = this.poly;
      let next = this.spare;
      poly.length = 0;
      for (const [px, pn] of shape) poly.push(px, pn);
      for (let side = 0; side < 3 && poly.length; side++) {
        const p = side === 0 ? a : side === 1 ? b : c;
        const q = side === 0 ? b : side === 1 ? c : a;
        const px = x[p]!;
        const pn = n[p]!;
        const ex = x[q]! - px;
        const en = n[q]! - pn;
        next.length = 0;
        for (let i = 0; i < poly.length; i += 2) {
          const j = (i + 2) % poly.length;
          const d0 = ex * (poly[i + 1]! - pn) - en * (poly[i]! - px);
          const d1 = ex * (poly[j + 1]! - pn) - en * (poly[j]! - px);
          if (d0 >= 0) next.push(poly[i]!, poly[i + 1]!);
          if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) {
            const s = d0 / (d0 - d1);
            next.push(poly[i]! + (poly[j]! - poly[i]!) * s, poly[i + 1]! + (poly[j + 1]! - poly[i + 1]!) * s);
          }
        }
        [poly, next] = [next, poly];
      }
      if (poly.length < 6) continue;
      let area = 0;
      for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2)
        area += poly[j]! * poly[i + 1]! - poly[i]! * poly[j + 1]!;
      if (area < 2e-5) continue;

      const ux = x[b]! - x[a]!;
      const un = n[b]! - n[a]!;
      const wx = x[c]! - x[a]!;
      const wn = n[c]! - n[a]!;
      const det = ux * wn - un * wx;
      const hu = heights[b]! - heights[a]!;
      const hw = heights[c]! - heights[a]!;
      const gx = (hu * wn - hw * un) / det;
      const gn = (hw * ux - hu * wx) / det;
      const normalScale = 32767 / Math.hypot(gx, gn, 1);
      const first = this.positions.length / 3;
      for (let i = 0; i < poly.length; i += 2) {
        const px = poly[i]!;
        const pn = poly[i + 1]!;
        this.positions.push(px, heights[a]! + gx * (px - x[a]!) + gn * (pn - n[a]!) + LIFT, -pn);
        this.normals.push(-gx * normalScale, normalScale, gn * normalScale, 0);
        describe(px, pn, this.uvs, this.data);
        if (i >= 4) this.indices.push(first, first + i / 2 - 1, first + i / 2);
      }
    }
  }

  finish(): DecalPart {
    return {
      positions: new Float32Array(this.positions),
      normals: new Int16Array(this.normals),
      uvs: new Float32Array(this.uvs),
      data: new Float32Array(this.data),
      indices: new Uint32Array(this.indices),
    };
  }
}

/** Repeatable pseudo-random number in 0-1 from a position. */
const hash = (x: number, n: number, salt: number) => {
  const s = Math.sin(x * 12.9898 + n * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

/** Metres painted and left free, as Norma 8.2-IC has them in town: between lanes, and where one gives way. */
const DASH = { dashed: [2, 5.5], yield: [0.8, 0.4] } as const;
const BAR = 0.5;
/** data.w of the painted layer: PAINT and the colour, PATCH, or SYMBOL and the colour. */
const PAINT = 0;
const PATCH = 1;
const BUTTONS = 5;
const RIBS = 6;
const SYMBOL = 8;
const COLOURS: Record<PaintColour, number> = { white: 0, yellow: 2, blue: 3, red: 4 };

/**
 * Road paint and asphalt repairs, one draw call per 500 m group. uv is metres along and across, from the middle for
 * patches; on symbols it is the position in their sheet. data: half width, then lane coordinate and weight for paint or
 * half length for patches, then the kind.
 */
export function* buildMarkings(
  world: Pick<WorldData, "streets">,
  mesh: GroundMesh,
  lanes: Lanes,
): Steps<void, DecalPart | undefined> {
  const groups = Array.from({ length: 4 }, () => new Decals(mesh));
  const groupAt = (x: number, n: number) => groups[(n > 0 ? 2 : 0) + (x > 0 ? 1 : 0)]!;

  /** Rectangle from the middle of one short side to the middle of the other. */
  const strip = (
    ax: number,
    an: number,
    bx: number,
    bn: number,
    width: number,
    start: number,
    kind: number,
    skewA = 0,
    skewB = 0,
  ) => {
    const length = Math.hypot(bx - ax, bn - an);
    if (length < 0.02) return;
    const dx = (bx - ax) / length;
    const dn = (bn - an) / length;
    const h = width / 2;
    const corner = (px: number, pn: number, along: number, across: number): Point => [
      px + dx * along - dn * across,
      pn + dn * along + dx * across,
    ];
    const middle = kind === PATCH ? length / 2 : -start;
    const random = kind === PATCH ? hash(ax, an, 3) : 0;
    groupAt(ax, an).add(
      [
        corner(ax, an, skewA * h, -h),
        corner(bx, bn, skewB * h, -h),
        corner(bx, bn, -skewB * h, h),
        corner(ax, an, -skewA * h, h),
      ],
      (x, n, uv, data) => {
        uv.push((x - ax) * dx + (n - an) * dn - middle, (n - an) * dx - (x - ax) * dn);
        if (kind === PATCH) data.push(h, length / 2, random, kind);
        else {
          lanes.locate(x, n);
          data.push(h, lanes.u, lanes.weight, kind);
        }
      },
      kind === PATCH ? "asphalt" : "road",
    );
  };

  // Trenches of old utility works: long ones along the street, short ones straight across it.
  for (const way of world.streets.ways) {
    yield;
    if (way.width < 3.5 || !/^(residential|living_street|unclassified|tertiary|secondary|primary)$/.test(way.highway))
      continue;
    for (let i = 0; i + 3 < way.path.length; i += 2) {
      const ax = way.path[i]!;
      const an = -way.path[i + 1]!;
      const length = Math.hypot(way.path[i + 2]! - ax, -way.path[i + 3]! - an);
      if (length < 6) continue;
      const dx = (way.path[i + 2]! - ax) / length;
      const dn = (-way.path[i + 3]! - an) / length;
      for (let s = 3 + 14 * hash(ax, an, 1); s < length - 4; s += 16 + 30 * hash(ax + s, an, 2)) {
        const px = ax + dx * s;
        const pn = an + dn * s;
        const size = hash(px, pn, 4);
        const side = (hash(px, pn, 5) - 0.5) * (way.width - 2);
        if (size > 0.72) {
          const reach = way.width / 2 + 0.6;
          strip(px + dn * reach, pn - dx * reach, px - dn * reach, pn + dx * reach, 0.5 + size * 0.5, 0, PATCH);
        } else {
          const run = Math.min(length - s, 1.2 + size * 11);
          strip(
            px - dn * side,
            pn + dx * side,
            px - dn * side + dx * run,
            pn + dx * side + dn * run,
            0.6 + hash(px, pn, 6) * 1.1,
            0,
            PATCH,
          );
        }
      }
    }
  }

  for (const c of world.streets.crossings) {
    yield;
    const dx = -Math.sin(c.heading);
    const dn = Math.cos(c.heading);
    const bars = Math.max(1, Math.floor((c.length + BAR * 0.6) / (2 * BAR)));
    for (let b = 0; b < bars; b++) {
      const u = (b - (bars - 1) / 2) * 2 * BAR;
      const px = c.x + dx * u;
      const pn = -c.z + dn * u;
      const h = c.width / 2;
      strip(px + dn * h, pn - dx * h, px - dn * h, pn + dx * h, BAR, 0, PAINT);
    }
  }

  // Sabadell detail 01-01-06: 60 cm warning strip along the kerb, 80 cm guide along the crossing.
  for (const { x, n, dx, dn, kerb, skew, half } of mesh.ramps.ramps) {
    yield;
    const corner = (depth: number, across: number): Point => {
      const along = kerb + depth + skew * across;
      return [x + dx * along - dn * across, n + dn * along + dx * across];
    };
    const band = (from: number, to: number, h: number, kind: number) => {
      groupAt(x, n).add(
        [corner(from, -h), corner(to, -h), corner(to, h), corner(from, h)],
        (px, pn, uv, data) => {
          const across = (pn - n) * dx - (px - x) * dn;
          uv.push((px - x) * dx + (pn - n) * dn - kerb - skew * across - from, across);
          data.push(h, 0, 0, kind);
        },
        "footway",
      );
    };
    band(0.2, 0.8, half, BUTTONS);
    band(0.8, 2.8, Math.min(half, 0.4), RIBS);
  }

  for (const m of world.streets.markings) {
    yield;
    const count = m.path.length / 2;
    const xs = m.path.filter((_, i) => i % 2 === 0);
    const ns = m.path.filter((_, i) => i % 2 === 1).map((z) => -z);
    let travelled = 0;
    /** Slope of the mitre at vertex i, as advance along the segment per half width. */
    const skew = (i: number) => {
      if (i <= 0 || i >= count - 1) return 0;
      const ax = xs[i]! - xs[i - 1]!;
      const an = ns[i]! - ns[i - 1]!;
      const bx = xs[i + 1]! - xs[i]!;
      const bn = ns[i + 1]! - ns[i]!;
      return Math.max(-2, Math.min(2, Math.tan(Math.atan2(ax * bn - an * bx, ax * bx + an * bn) / 2)));
    };
    for (let i = 0; i + 1 < count; i++) {
      const length = Math.hypot(xs[i + 1]! - xs[i]!, ns[i + 1]! - ns[i]!);
      if (length < 0.02) continue;
      const dx = (xs[i + 1]! - xs[i]!) / length;
      const dn = (ns[i + 1]! - ns[i]!) / length;
      const kind = PAINT + COLOURS[m.colour ?? "white"];
      const dash = m.dash ?? (m.kind === "dashed" || m.kind === "yield" ? DASH[m.kind] : null);
      if (dash) {
        const period = dash[0] + dash[1];
        for (let d = Math.floor(travelled / period) * period; d < travelled + length; d += period) {
          const from = Math.max(0, d - travelled);
          const to = Math.min(length, d + dash[0] - travelled);
          if (to <= from) continue;
          strip(
            xs[i]! + dx * from,
            ns[i]! + dn * from,
            xs[i]! + dx * to,
            ns[i]! + dn * to,
            m.width,
            travelled + from,
            kind,
          );
        }
      } else {
        strip(xs[i]!, ns[i]!, xs[i + 1]!, ns[i + 1]!, m.width, travelled, kind, skew(i), -skew(i + 1));
      }
      travelled += length;
    }
  }

  for (const s of world.streets.symbols ?? []) {
    if (!isSymbol(s.kind)) continue;
    yield;
    const { width, length } = SYMBOLS[s.kind];
    const cell = SYMBOL_CELLS[s.kind];
    const kind = SYMBOL + COLOURS[s.colour ?? "white"];
    // The way of those who read it, and their right.
    const [dx, dn] = [-Math.sin(s.heading), Math.cos(s.heading)];
    const corner = (right: number, on: number): Point => [
      s.x + dn * right * width + dx * on * length,
      -s.z - dx * right * width + dn * on * length,
    ];
    groupAt(s.x, -s.z).add(
      [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)],
      (x, n, uv, data) => {
        const right = ((x - s.x) * dn - (n + s.z) * dx) / width + 0.5;
        const on = ((x - s.x) * dx + (n + s.z) * dn) / length + 0.5;
        uv.push((cell.x + cell.width * right) / SYMBOL_SHEET, (cell.y + cell.height * (1 - on)) / SYMBOL_SHEET);
        lanes.locate(x, n);
        data.push(1, lanes.u, lanes.weight, kind);
      },
    );
  }
  for (const group of groups) {
    const part = group.finish();
    yield part.indices.length > 0 ? part : undefined;
  }
}

/** Cells of the cover atlas, u from the left and v from the top, in quarters. */
const ROUND = [0, 0, 2, 2] as const;
const GRATE = [2, 0, 4, 1] as const;
const LID = [2, 1, 3, 2] as const;
const DRAIN_SPACING = 24;

/** Manhole covers where the props say so, and drain grates against the kerbs. uv is the position in the atlas. */
export function* buildCovers(world: Pick<WorldData, "streets" | "props">, mesh: GroundMesh): Steps<DecalPart> {
  const decals = new Decals(mesh);
  const place = (
    x: number,
    n: number,
    dx: number,
    dn: number,
    along: number,
    across: number,
    cell: readonly [number, number, number, number],
  ) => {
    const corner = (u: number, v: number): Point => [x + dx * u - dn * v, n + dn * u + dx * v];
    decals.add(
      [
        corner(-along / 2, -across / 2),
        corner(along / 2, -across / 2),
        corner(along / 2, across / 2),
        corner(-along / 2, across / 2),
      ],
      (px, pn, uv, data) => {
        const s = ((px - x) * dx + (pn - n) * dn) / along + 0.5;
        const t = ((pn - n) * dx - (px - x) * dn) / across + 0.5;
        uv.push((cell[0] + (cell[2] - cell[0]) * s) / 4, 1 - (cell[3] - (cell[3] - cell[1]) * t) / 4);
        data.push(0, 0, 0, 0);
      },
    );
  };
  for (const item of world.props.items) {
    if (item.type !== "manhole") continue;
    const dx = -Math.sin(item.heading);
    const dn = Math.cos(item.heading);
    if (item.variant % 3 === 2) place(item.x, -item.z, dx, dn, 0.62, 0.62, LID);
    else place(item.x, -item.z, dx, dn, 0.66, 0.66, ROUND);
  }

  yield;

  const { kerbs, kerbCount, classes, x, n } = mesh;
  const spots = new Map<number, Point[]>();
  const block = (v: number) => Math.floor((v + HALF) / DRAIN_SPACING);
  for (let k = 0; k < kerbCount; k++) {
    if ((k & 4095) === 4095) yield;
    const beyond = kerbs[k * 3 + 2]!;
    if (beyond <= 0 || classes[beyond]!.material !== "asphalt") continue;
    const a = kerbs[k * 3]!;
    const b = kerbs[k * 3 + 1]!;
    const length = Math.hypot(x[b]! - x[a]!, n[b]! - n[a]!);
    if (length < 1.1) continue;
    const dx = (x[b]! - x[a]!) / length;
    const dn = (n[b]! - n[a]!) / length;
    const mx = (x[a]! + x[b]!) / 2;
    const mn = (n[a]! + n[b]!) / 2;
    if (hash(mx, mn, 7) > 0.35) continue;
    if (world.streets.crossings.some((c) => Math.hypot(c.x - mx, -c.z - mn) < c.length / 2 + 2)) continue;
    let crowded = false;
    for (let r = -1; r <= 1 && !crowded; r++) {
      for (let c = -1; c <= 1 && !crowded; c++) {
        const near = spots.get((block(mn) + r) * 1000 + block(mx) + c);
        crowded = near !== undefined && near.some(([px, pn]) => Math.hypot(px - mx, pn - mn) < DRAIN_SPACING);
      }
    }
    if (crowded) continue;
    const key = block(mn) * 1000 + block(mx);
    const list = spots.get(key);
    if (list) list.push([mx, mn]);
    else spots.set(key, [[mx, mn]]);
    // Raised ground is on the left of a -> b, so the gutter is on the right.
    place(mx + dn * 0.2, mn - dx * 0.2, dx, dn, 0.72, 0.36, GRATE);
  }
  return decals.finish();
}
