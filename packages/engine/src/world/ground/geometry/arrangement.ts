import { HALF, type Ring, type StreetsFile, type SurfaceMaterial } from "@arraona/shared";
import type { Steps } from "@arraona/world";

/**
 * Planar arrangement of all ground surfaces. Coordinates are integer centimetres, east and north, so orientation tests
 * are exact and the mesh grid (offset by a fraction of a centimetre) can never pass through a vertex.
 */
export interface Arrangement {
  /** classes[0] is the void: ground that no surface covers, i.e. under buildings. */
  classes: GroundClass[];
  vertexCount: number;
  x: Float64Array;
  n: Float64Array;
  edgeCount: number;
  a: Int32Array;
  b: Int32Array;
  /** Class on the left and on the right of a -> b. */
  left: Uint16Array;
  right: Uint16Array;
}

/** Surfaces that look and behave the same; borders inside a class are dissolved. */
export interface GroundClass {
  material: SurfaceMaterial;
  raised: boolean;
  /** Patios behind walls, where nobody walks and the mesh may be coarser. */
  court: boolean;
  /** Direction of the paving grid: angle of the u axis from east towards north. */
  axis: number;
}

/** Borders on the edge of the square move out here, past the last grid line, so the grid itself cuts them. */
const OUTSIDE = HALF * 100 + 2;
const BORDER = HALF * 100 - 1;
/** Crumbs left over from clipping, square metres. Their neighbours take the ground. */
const CRUMB = 0.05;
/** Vertices this close to an edge or to another vertex are welded to it. */
const WELD = 1.5;
const CELL = 400;
const CELLS = 2 * Math.ceil((HALF * 100) / CELL + 2);
const cellOf = (v: number) => Math.min(CELLS - 1, Math.max(0, Math.floor(v / CELL) + CELLS / 2));

const RAISED = { sidewalk: true, court: true, green: true, road: false, pedestrian: false, parking: false } as const;
const DIRECTIONAL: Partial<Record<SurfaceMaterial, true>> = { panot: true, stone: true, cobble: true, concrete: true };

class Ints {
  data: Int32Array;
  length = 0;
  constructor(capacity: number) {
    this.data = new Int32Array(capacity);
  }
  push(v: number) {
    if (this.length === this.data.length) {
      const grown = new Int32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length++] = v;
  }
}

/** Open-addressing map from a pair of integers to a dense id. */
class PairIds {
  size = 0;
  p: Int32Array;
  q: Int32Array;
  private slots: Int32Array;
  private mask: number;
  constructor(capacity: number) {
    let bits = 4;
    while (1 << bits < capacity * 2) bits++;
    this.slots = new Int32Array(1 << bits);
    this.mask = (1 << bits) - 1;
    this.p = new Int32Array(1 << (bits - 1));
    this.q = new Int32Array(1 << (bits - 1));
  }
  id(p: number, q: number): number {
    let h = Math.imul(p, 0x9e3779b1) ^ Math.imul(q, 0x85ebca6b);
    h = (h ^ (h >>> 15)) & this.mask;
    for (;;) {
      const s = this.slots[h]!;
      if (s === 0) break;
      if (this.p[s - 1] === p && this.q[s - 1] === q) return s - 1;
      h = (h + 1) & this.mask;
    }
    if (this.size === this.p.length) {
      this.grow();
      return this.id(p, q);
    }
    this.p[this.size] = p;
    this.q[this.size] = q;
    this.slots[h] = ++this.size;
    return this.size - 1;
  }
  private grow() {
    const next = new PairIds(this.p.length * 2);
    for (let i = 0; i < this.size; i++) next.id(this.p[i]!, this.q[i]!);
    this.p = next.p;
    this.q = next.q;
    this.slots = next.slots;
    this.mask = next.mask;
  }
}

const CLAIMS = 4;

/**
 * Undirected edges, each with the classes that lie along it: positive on the left of p -> q, negative on the right.
 * A class on both sides cancels out. That dissolves borders inside a class, and when welding folds a sliver flat it
 * leaves what lay on either side of the sliver.
 */
class Edges {
  ids: PairIds;
  claims: Int16Array;
  /** Edges that welding has shifted since the last pass, by id. Every edge counts as shifted when null. */
  shifted: number[] | null = null;
  constructor(capacity: number) {
    this.ids = new PairIds(capacity);
    this.claims = new Int16Array(this.ids.p.length * CLAIMS);
  }
  /** Adds a class on the left of a -> b, or on its right when negative. */
  add(a: number, b: number, cls: number) {
    if (a === b || cls === 0) return;
    const e = a < b ? this.ids.id(a, b) : this.ids.id(b, a);
    const claim = a < b ? cls : -cls;
    if (e * CLAIMS >= this.claims.length) {
      const grown = new Int16Array(this.ids.p.length * CLAIMS);
      grown.set(this.claims);
      this.claims = grown;
    }
    const { claims } = this;
    let free = -1;
    for (let k = e * CLAIMS; k < (e + 1) * CLAIMS; k++) {
      if (claims[k] === -claim) {
        claims[k] = 0;
        return;
      }
      if (claims[k] === 0 && free < 0) free = k;
    }
    if (free >= 0) claims[free] = claim;
  }
  copy(source: Edges, e: number, a: number, b: number) {
    for (let k = e * CLAIMS; k < (e + 1) * CLAIMS; k++) this.add(a, b, source.claims[k]!);
  }
  /** Class on the left (side 1) or right (side -1) of p -> q. */
  side(e: number, side: 1 | -1): number {
    for (let k = e * CLAIMS; k < (e + 1) * CLAIMS; k++) if (this.claims[k]! * side > 0) return this.claims[k]! * side;
    return 0;
  }
}

function ringArea(ring: Ring): number {
  let area = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
    area += ring[j + 1]! * ring[i]! - ring[j]! * ring[i + 1]!;
  return area / 2;
}

/** Heading of a ring's walls, modulo a quarter turn, in half degrees. */
export function gridAxis(ring: Ring): number {
  let c = 0;
  let s = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const dx = ring[i]! - ring[j]!;
    const dn = ring[j + 1]! - ring[i + 1]!;
    const length = Math.hypot(dx, dn);
    const angle = Math.atan2(dn, dx) * 4;
    c += Math.cos(angle) * length;
    s += Math.sin(angle) * length;
  }
  return (Math.round((Math.atan2(s, c) / 4) * (360 / Math.PI)) + 180) % 180;
}

export function* buildArrangement(streets: StreetsFile): Steps<Arrangement> {
  const classes: GroundClass[] = [{ material: "concrete", raised: false, court: false, axis: 0 }];
  const classIds = new Map<string, number>();
  const points = new PairIds(1 << 16);
  let edges = new Edges(1 << 16);

  const loop: number[] = [];
  const quantize = (v: number) => {
    const cm = Math.round(v * 100);
    return cm >= BORDER ? OUTSIDE : cm <= -BORDER ? -OUTSIDE : cm;
  };
  const addRing = (ring: Ring, cls: number, hole: boolean) => {
    loop.length = 0;
    for (let i = 0; i < ring.length; i += 2) {
      const id = points.id(quantize(ring[i]!), quantize(-ring[i + 1]!));
      if (loop[loop.length - 1] !== id) loop.push(id);
    }
    const claim = ringArea(ring) > 0 !== hole ? cls : -cls;
    for (let i = 0; i < loop.length; i++) edges.add(loop[i]!, loop[(i + 1) % loop.length]!, claim);
  };
  for (const s of streets.surfaces) {
    if (Math.abs(ringArea(s.ring)) < CRUMB) continue;
    const raised = RAISED[s.kind];
    const axis = DIRECTIONAL[s.material] ? (s.axis ?? gridAxis(s.ring)) : 0;
    const court = s.kind === "court";
    const key = `${s.material}${raised}${court}${axis}`;
    let cls = classIds.get(key);
    if (cls === undefined) {
      cls = classes.length;
      classIds.set(key, cls);
      classes.push({ material: s.material, raised, court, axis: (axis * Math.PI) / 360 });
    }
    addRing(s.ring, cls, false);
    for (const hole of s.holes) if (Math.abs(ringArea(hole)) >= CRUMB) addRing(hole, cls, true);
    yield;
  }

  for (let pass = 0; pass < 8; pass++) {
    const next = yield* node(points, edges);
    if (!next) break;
    edges = next;
  }
  yield;
  return compact(classes, points, edges);
}

/** Splits edges at the vertices and other edges they touch. Returns null when nothing does. */
function* node(points: PairIds, edges: Edges): Steps<Edges | null> {
  const { p: ea, q: eb, size: count } = edges.ids;
  const px = points.p;
  const pn = points.q;

  const head = new Int32Array(CELLS * CELLS).fill(-1);
  const item = new Ints(count * 3);
  const chain = new Ints(count * 3);
  const moved = new Uint8Array(count).fill(edges.shifted ? 0 : 1);
  if (edges.shifted) for (const e of edges.shifted) moved[e] = 1;
  /** Cells where something moved. Nothing new can touch anywhere else. */
  const dirty = new Uint8Array(CELLS * CELLS);
  for (let e = 0; e < count; e++) {
    if ((e & 4095) === 4095) yield;
    let ax = px[ea[e]!]!;
    let an = pn[ea[e]!]!;
    let bx = px[eb[e]!]!;
    let bn = pn[eb[e]!]!;
    if (an > bn) {
      [ax, bx] = [bx, ax];
      [an, bn] = [bn, an];
    }
    const r1 = cellOf(bn + WELD);
    for (let r = cellOf(an - WELD); r <= r1; r++) {
      const low = Math.max(an, (r - CELLS / 2) * CELL - WELD);
      const high = Math.min(bn, (r + 1 - CELLS / 2) * CELL + WELD);
      const slope = bn > an ? (bx - ax) / (bn - an) : 0;
      const x0 = bn > an ? ax + slope * (low - an) : ax;
      const x1 = bn > an ? ax + slope * (high - an) : bx;
      const c1 = cellOf(Math.max(x0, x1) + WELD);
      for (let c = cellOf(Math.min(x0, x1) - WELD); c <= c1; c++) {
        item.push(e);
        chain.push(head[r * CELLS + c]!);
        head[r * CELLS + c] = item.length - 1;
        if (moved[e]) dirty[r * CELLS + c] = 1;
      }
    }
  }

  const parent = new Int32Array(points.size + 1);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (v: number) => {
    while (parent[v] !== v) v = parent[v]!;
    return v;
  };
  const cuts: { edge: number; t: number; vertex: number }[] = [];
  let changed = false;

  const used = new Uint8Array(points.size);
  for (let e = 0; e < count; e++) used[ea[e]!] = used[eb[e]!] = 1;
  const vertexCount = points.size;
  for (let v = 0; v < vertexCount; v++) {
    if ((v & 4095) === 4095) yield;
    if (!used[v]) continue;
    const x = px[v]!;
    const n = pn[v]!;
    const cell = cellOf(n) * CELLS + cellOf(x);
    if (!dirty[cell]) continue;
    for (let k = head[cell]!; k >= 0; k = chain.data[k]!) {
      const e = item.data[k]!;
      const a = ea[e]!;
      const b = eb[e]!;
      if (a === v || b === v) continue;
      const dx = px[b]! - px[a]!;
      const dn = pn[b]! - pn[a]!;
      const rx = x - px[a]!;
      const rn = n - pn[a]!;
      const cross = dx * rn - dn * rx;
      const length2 = dx * dx + dn * dn;
      if (cross * cross > WELD * WELD * length2) continue;
      const t = (rx * dx + rn * dn) / length2;
      const margin = WELD / Math.sqrt(length2);
      if (t < -margin || t > 1 + margin) continue;
      const end = t < margin ? a : t > 1 - margin ? b : -1;
      if (end < 0) {
        cuts.push({ edge: e, t, vertex: v });
        changed = true;
      } else if (Math.hypot(px[end]! - x, pn[end]! - n) <= WELD) {
        const p = find(v);
        const q = find(end);
        if (p !== q) {
          parent[Math.max(p, q)] = Math.min(p, q);
          changed = true;
        }
      }
    }
  }

  for (let cell = 0; cell < head.length; cell++) {
    if ((cell & 2047) === 2047) yield;
    if (!dirty[cell]) continue;
    for (let k = head[cell]!; k >= 0; k = chain.data[k]!) {
      const e = item.data[k]!;
      const a = ea[e]!;
      const b = eb[e]!;
      const ax = px[a]!;
      const an = pn[a]!;
      const dx = px[b]! - ax;
      const dn = pn[b]! - an;
      for (let m = chain.data[k]!; m >= 0; m = chain.data[m]!) {
        const f = item.data[m]!;
        const c = ea[f]!;
        const d = eb[f]!;
        if (a === c || a === d || b === c || b === d) continue;
        const s0 = dx * (pn[c]! - an) - dn * (px[c]! - ax);
        const s1 = dx * (pn[d]! - an) - dn * (px[d]! - ax);
        if ((s0 <= 0 && s1 <= 0) || (s0 >= 0 && s1 >= 0)) continue;
        const fx = px[d]! - px[c]!;
        const fn = pn[d]! - pn[c]!;
        const t0 = fx * (an - pn[c]!) - fn * (ax - px[c]!);
        const t1 = fx * (an + dn - pn[c]!) - fn * (ax + dx - px[c]!);
        if ((t0 <= 0 && t1 <= 0) || (t0 >= 0 && t1 >= 0)) continue;
        const t = t0 / (t0 - t1);
        const x = ax + dx * t;
        const n = an + dn * t;
        if (cellOf(n) * CELLS + cellOf(x) !== cell) continue;
        const vertex = points.id(Math.round(x), Math.round(n));
        cuts.push({ edge: e, t, vertex }, { edge: f, t: s0 / (s0 - s1), vertex });
        changed = true;
      }
    }
  }
  if (!changed) return null;

  cuts.sort((p, q) => p.edge - q.edge || p.t - q.t);
  const result = new Edges(count + cuts.length);
  const resolve = (v: number) => (v < parent.length ? find(v) : v);
  result.shifted = [];
  let c = 0;
  for (let e = 0; e < count; e++) {
    if ((e & 8191) === 8191) yield;
    let from = resolve(ea[e]!);
    const last = resolve(eb[e]!);
    const shifted = from !== ea[e] || last !== eb[e] || (c < cuts.length && cuts[c]!.edge === e);
    for (; c < cuts.length && cuts[c]!.edge === e; c++) {
      const to = resolve(cuts[c]!.vertex);
      result.copy(edges, e, from, to);
      if (from !== to) result.shifted.push(result.ids.id(Math.min(from, to), Math.max(from, to)));
      from = to;
    }
    result.copy(edges, e, from, last);
    if (shifted && from !== last) result.shifted.push(result.ids.id(Math.min(from, last), Math.max(from, last)));
  }
  return result;
}

/** Drops edges without claims, then vertices that no longer bend anything. */
function compact(classes: GroundClass[], points: PairIds, edges: Edges): Arrangement {
  const { p, q, size } = edges.ids;
  const a = new Int32Array(size);
  const b = new Int32Array(size);
  const left = new Uint16Array(size);
  const right = new Uint16Array(size);
  let count = 0;
  for (let e = 0; e < size; e++) {
    left[count] = edges.side(e, 1);
    right[count] = edges.side(e, -1);
    if (left[count] === right[count]) continue;
    a[count] = p[e]!;
    b[count] = q[e]!;
    count++;
  }

  const degree = new Uint8Array(points.size);
  const first = new Int32Array(points.size).fill(-1);
  const second = new Int32Array(points.size).fill(-1);
  for (let e = 0; e < count; e++) {
    for (const v of [a[e]!, b[e]!]) {
      if (degree[v]! < 255) degree[v]!++;
      if (first[v]! < 0) first[v] = e;
      else second[v] = e;
    }
  }
  const drift = new Float32Array(count);
  const dead = new Uint8Array(count);
  for (let v = 0; v < points.size; v++) {
    if (degree[v] !== 2) continue;
    const e = first[v]!;
    const f = second[v]!;
    if (e === f) continue;
    const from = a[e] === v ? b[e]! : a[e]!;
    const to = a[f] === v ? b[f]! : a[f]!;
    if (from === to) continue;
    const dx = points.p[to]! - points.p[from]!;
    const dn = points.q[to]! - points.q[from]!;
    const length = Math.hypot(dx, dn);
    const rx = points.p[v]! - points.p[from]!;
    const rn = points.q[v]! - points.q[from]!;
    const t = rx * dx + rn * dn;
    const off = Math.abs(dx * rn - dn * rx) / length + Math.max(drift[e]!, drift[f]!);
    if (off > 0.9 || t <= 0 || t >= length * length) continue;
    const l = b[e] === v ? left[e]! : right[e]!;
    const r = b[e] === v ? right[e]! : left[e]!;
    if (l !== (a[f] === v ? left[f]! : right[f]!) || r !== (a[f] === v ? right[f]! : left[f]!)) continue;
    a[e] = from;
    b[e] = to;
    left[e] = l;
    right[e] = r;
    drift[e] = off;
    dead[f] = 1;
    if (first[to] === f) first[to] = e;
    else if (second[to] === f) second[to] = e;
  }

  // Straightening can lay two edges on top of each other.
  const merged = new Edges(count);
  for (let e = 0; e < count; e++) {
    if (dead[e]) continue;
    merged.add(a[e]!, b[e]!, left[e]!);
    merged.add(a[e]!, b[e]!, -right[e]!);
  }

  const remap = new Int32Array(points.size).fill(-1);
  const x = new Float64Array(points.size);
  const n = new Float64Array(points.size);
  let vertexCount = 0;
  const remapVertex = (v: number) => {
    if (remap[v]! < 0) {
      x[vertexCount] = points.p[v]!;
      n[vertexCount] = points.q[v]!;
      remap[v] = vertexCount++;
    }
    return remap[v]!;
  };
  let kept = 0;
  for (let e = 0; e < merged.ids.size; e++) {
    left[kept] = merged.side(e, 1);
    right[kept] = merged.side(e, -1);
    if (left[kept] === right[kept]) continue;
    a[kept] = remapVertex(merged.ids.p[e]!);
    b[kept] = remapVertex(merged.ids.q[e]!);
    kept++;
  }
  return { classes, vertexCount, x, n, edgeCount: kept, a, b, left, right };
}
