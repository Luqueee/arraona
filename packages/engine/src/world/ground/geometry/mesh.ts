import { HALF, KERB, TERRAIN_MARGIN, TERRAIN_N, sampleTerrain, type StreetsFile, type Terrain } from "@arraona/shared";
import { DeckHeights } from "../../decks";
import { buildArrangement, type GroundClass } from "./arrangement";
import { Ramps } from "../ramps";
import { Regions } from "./regions";
import type { Steps } from "@arraona/world";
import { Triangulator, bridgeHole } from "./triangulate";

/**
 * The whole square as one conforming triangle mesh: every surface, and the void under buildings, cut by a grid of 4 m
 * cells that refines to 1 m where the terrain bends and to 0.5 m on kerb ramps. All triangles share vertices, so
 * there are no cracks and no T-junctions.
 */
export interface GroundMesh {
  terrain: Terrain;
  classes: GroundClass[];
  ramps: Ramps;
  vertexCount: number;
  /** East and north, metres. */
  x: Float64Array;
  n: Float64Array;
  /** Height as flush ground and as raised ground. */
  low: Float32Array;
  high: Float32Array;
  triangleCount: number;
  /** Counter-clockwise seen from above. */
  triangles: Int32Array;
  triangleClass: Uint16Array;
  leafCount: number;
  /** South-west corner and size of each cell, in half metres. */
  leafI: Int32Array;
  leafJ: Int32Array;
  leafSize: Uint8Array;
  /** Triangles of leaf k are leafStart[k] .. leafStart[k + 1]. */
  leafStart: Int32Array;
  /** Leaf of every 4 m cell, or ~block into `blocks` when it is subdivided. */
  top: Int32Array;
  blocks: Int32Array;
  kerbCount: number;
  /** Triples a, b, class beyond: raised ground is left of a -> b. Class BEYOND is the edge of the square. */
  kerbs: Int32Array;
  /** Whether each class is raised, for lookups. */
  raised: Uint8Array;
}

export const BEYOND = -1;

/** Sides of the square where another cell goes on. */
export interface Joined {
  north: boolean;
  east: boolean;
  south: boolean;
  west: boolean;
}
export const ALONE: Joined = { north: false, east: false, south: false, west: false };
/** Half-metre cells per 4 m cell. */
export const FINE_PER_TOP = 8;
const TOP = FINE_PER_TOP;
const FINE = (2 * HALF) / 0.5;
/** Terrain sample at the south-west corner of the square. */
const WEST = TERRAIN_MARGIN;
const SOUTH = TERRAIN_N - 1 - TERRAIN_MARGIN;
export const TOPS_PER_SIDE = FINE / TOP;
const TOPS = TOPS_PER_SIDE;
const MAX_DEVIATION = 0.02;
/** Bound for cells cut by a border. Their triangles deviate by less than the terrain's spread around a plane. */
const MAX_SPREAD = 0.03;
/** Both bounds are this many times looser in patios. */
const COURT_SLACK = 3;

const EDGE = HALF * 100 + 0.5;
/** Makes every coordinate positive, for sorting by it. */
const SHIFT = HALF * 100 + 10000;
const lineX = Float64Array.from({ length: FINE + 1 }, (_, i) =>
  i === 0 ? -EDGE : i === FINE ? EDGE : -HALF * 100 + i * 50 + 0.5,
);
const lineN = Float64Array.from({ length: FINE + 1 }, (_, i) =>
  i === 0 ? -EDGE : i === FINE ? EDGE : -HALF * 100 + i * 50 + 0.37,
);
const fineX = (x: number) => Math.min(FINE - 1, Math.max(0, Math.floor((x + HALF * 100 - 0.5) / 50)));
const fineN = (n: number) => Math.min(FINE - 1, Math.max(0, Math.floor((n + HALF * 100 - 0.37) / 50)));

function growInt(a: Int32Array): Int32Array<ArrayBuffer> {
  const b = new Int32Array(a.length * 2);
  b.set(a);
  return b;
}
function growFloat(a: Float64Array): Float64Array<ArrayBuffer> {
  const b = new Float64Array(a.length * 2);
  b.set(a);
  return b;
}

/** Best diagonal of a flat-shaded quad over an m x m block of terrain samples. */
let quadDiagonal = 0;
function quadDeviation(t: Terrain, column: number, row: number, m: number): number {
  const sw = t[row * TERRAIN_N + column]!;
  const se = t[row * TERRAIN_N + column + m]!;
  const nw = t[(row - m) * TERRAIN_N + column]!;
  const ne = t[(row - m) * TERRAIN_N + column + m]!;
  let rising = 0;
  let falling = 0;
  for (let j = 0; j <= m; j++) {
    const sampleRow = (row - j) * TERRAIN_N + column;
    const v = j / m;
    for (let i = 0; i <= m; i++) {
      const h = t[sampleRow + i]!;
      const u = i / m;
      const a = u > v ? sw + (se - sw) * u + (ne - se) * v : sw + (nw - sw) * v + (ne - nw) * u;
      const b = u + v < 1 ? sw + (se - sw) * u + (nw - sw) * v : ne + (nw - ne) * (1 - u) + (se - ne) * (1 - v);
      rising = Math.max(rising, Math.abs(h - a));
      falling = Math.max(falling, Math.abs(h - b));
    }
  }
  quadDiagonal = rising <= falling ? 0 : 1;
  return Math.min(rising, falling);
}

const VOID = 0;
const STREET = 1;
const COURT = 2;
const ANY = -1;

/**
 * How far the terrain samples of a block that lie on one kind of ground spread around their best plane. A strip too
 * thin for more than a few samples is judged by the whole block.
 */
function spread(t: Terrain, column: number, row: number, m: number, ground: Uint8Array, kind: number): number {
  let count = 0;
  let si = 0;
  let sj = 0;
  let sh = 0;
  let ii = 0;
  let ij = 0;
  let jj = 0;
  let ih = 0;
  let jh = 0;
  let mask = 0;
  for (let j = 0; j <= m; j++) {
    for (let i = 0; i <= m; i++) {
      const sample = (row - j) * TERRAIN_N + column + i;
      if (kind !== ANY && ground[sample] !== kind) continue;
      const h = t[sample]!;
      mask |= 1 << (j * 5 + i);
      count++;
      si += i;
      sj += j;
      sh += h;
      ii += i * i;
      ij += i * j;
      jj += j * j;
      ih += i * h;
      jh += j * h;
    }
  }
  if (count === 0) return 0;
  if (count < 4) return spread(t, column, row, m, ground, ANY);
  const a = ii - (si * si) / count;
  const b = ij - (si * sj) / count;
  const c = jj - (sj * sj) / count;
  const p = ih - (si * sh) / count;
  const q = jh - (sj * sh) / count;
  const det = a * c - b * b;
  // Samples in a line only tell the slope along it.
  const gx = det > 1e-6 ? (p * c - q * b) / det : a >= c ? p / a : 0;
  const gn = det > 1e-6 ? (q * a - p * b) / det : a < c ? q / c : 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j <= m; j++) {
    for (let i = 0; i <= m; i++) {
      if (!(mask & (1 << (j * 5 + i)))) continue;
      const r = t[(row - j) * TERRAIN_N + column + i]! - gx * i - gn * j;
      if (r < lo) lo = r;
      if (r > hi) hi = r;
    }
  }
  return hi - lo;
}

export function* buildMesh(terrain: Terrain, streets: StreetsFile, joined = ALONE): Steps<GroundMesh> {
  const arrangement = yield* buildArrangement(streets);
  yield;
  const { classes, a: ea, b: eb, left, right, edgeCount } = arrangement;
  let x = new Float64Array(Math.max(1024, arrangement.vertexCount * 4));
  let n = new Float64Array(x.length);
  x.set(arrangement.x.subarray(0, arrangement.vertexCount));
  n.set(arrangement.n.subarray(0, arrangement.vertexCount));
  let vertexCount = arrangement.vertexCount;
  const addVertex = (vx: number, vn: number) => {
    if (vertexCount === x.length) {
      x = growFloat(x);
      n = growFloat(n);
    }
    x[vertexCount] = vx;
    n[vertexCount] = vn;
    return vertexCount++;
  };

  // ---- which 4 m cells hold edges ----
  const topHead = new Int32Array(TOPS * TOPS).fill(-1);
  let topEdge = new Int32Array(edgeCount * 3 + 16);
  let topNext = new Int32Array(topEdge.length);
  let topItems = 0;
  for (let e = 0; e < edgeCount; e++) {
    const flip = n[ea[e]!]! > n[eb[e]!]!;
    const a = flip ? eb[e]! : ea[e]!;
    const b = flip ? ea[e]! : eb[e]!;
    const ax = x[a]!;
    const an = n[a]!;
    const bn = n[b]!;
    const slope = bn > an ? (x[b]! - ax) / (bn - an) : 0;
    const r1 = fineN(bn) >> 3;
    for (let r = fineN(an) >> 3; r <= r1; r++) {
      const x0 = bn > an ? ax + slope * (Math.max(an, lineN[r * TOP]!) - an) : ax;
      const x1 = bn > an ? ax + slope * (Math.min(bn, lineN[r * TOP + TOP]!) - an) : x[b]!;
      const c1 = fineX(Math.max(x0, x1) + 0.1) >> 3;
      for (let c = fineX(Math.min(x0, x1) - 0.1) >> 3; c <= c1; c++) {
        if (topItems === topEdge.length) {
          topEdge = growInt(topEdge);
          topNext = growInt(topNext);
        }
        topEdge[topItems] = e;
        topNext[topItems] = topHead[r * TOPS + c]!;
        topHead[r * TOPS + c] = topItems++;
      }
    }
  }

  yield;
  const ramps = new Ramps(streets, arrangement, (x0, n0, x1, n1, visit) => {
    for (let r = fineN(n0) >> 3; r <= fineN(n1) >> 3; r++) {
      for (let c = fineX(x0) >> 3; c <= fineX(x1) >> 3; c++) {
        for (let k = topHead[r * TOPS + c]!; k >= 0; k = topNext[k]!) visit(topEdge[k]!);
      }
    }
  });

  yield;

  // ---- class of any point on the centre line of a half-metre row ----
  const rowStart = new Int32Array(FINE + 1);
  const rowCentre = (j: number) => -HALF * 100 + j * 50 + 25.37;
  const eachCrossing = (visit: (row: number, x: number, east: number) => void) => {
    for (let e = 0; e < edgeCount; e++) {
      const a = ea[e]!;
      const b = eb[e]!;
      const an = n[a]!;
      const bn = n[b]!;
      if (an === bn) continue;
      const slope = (x[b]! - x[a]!) / (bn - an);
      const from = Math.max(0, Math.ceil((Math.min(an, bn) - rowCentre(0)) / 50));
      const to = Math.min(FINE - 1, Math.floor((Math.max(an, bn) - rowCentre(0)) / 50));
      for (let j = from; j <= to; j++) visit(j, x[a]! + slope * (rowCentre(j) - an), bn > an ? right[e]! : left[e]!);
    }
  };
  eachCrossing((j) => rowStart[j + 1]!++);
  for (let j = 0; j < FINE; j++) rowStart[j + 1]! += rowStart[j]!;
  const rowItems = new Float64Array(rowStart[FINE]!);
  const cursor = rowStart.slice();
  eachCrossing((j, cx, east) => {
    rowItems[cursor[j]!++] = Math.round((cx + SHIFT) * 64) * 65536 + east;
  });
  yield;
  for (let j = 0; j < FINE; j++) rowItems.subarray(rowStart[j]!, rowStart[j + 1]!).sort();
  yield;
  const classAt = (j: number, px: number) => {
    const key = Math.round((px + SHIFT) * 64) * 65536;
    let lo = rowStart[j]!;
    let hi = rowStart[j + 1]!;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rowItems[mid]! < key) lo = mid + 1;
      else hi = mid;
    }
    return lo > rowStart[j]! ? rowItems[lo - 1]! % 65536 : 0;
  };

  /** What each terrain sample lies on: VOID, STREET or COURT. */
  const ground = new Uint8Array(TERRAIN_N * TERRAIN_N);
  for (let row = 0; row < TERRAIN_N; row++) {
    const j = fineN((HALF + TERRAIN_MARGIN - row) * 100);
    let k = rowStart[j]!;
    let kind = VOID;
    for (let column = 0; column < TERRAIN_N; column++) {
      const key = Math.round(((column - HALF - TERRAIN_MARGIN) * 100 + SHIFT) * 64) * 65536;
      for (; k < rowStart[j + 1]! && rowItems[k]! < key; k++) {
        const cls = rowItems[k]! % 65536;
        kind = cls === 0 ? VOID : classes[cls]!.court ? COURT : STREET;
      }
      ground[row * TERRAIN_N + column] = kind;
    }
  }
  yield;

  // ---- quadtree ----
  const top = new Int32Array(TOPS * TOPS);
  let blocks = new Int32Array(1 << 16);
  let blockCount = 0;
  let leafCount = 0;
  let leafI = new Int32Array(1 << 17);
  let leafJ = new Int32Array(1 << 17);
  let leafSize = new Uint8Array(1 << 17);
  const lattice = new Int32Array((FINE + 1) * (FINE + 1));
  const corner = (i: number, j: number) => {
    const k = j * (FINE + 1) + i;
    if (!lattice[k]) lattice[k] = addVertex(lineX[i]!, lineN[j]!) + 1;
  };
  const addLeaf = (i: number, j: number, s: number) => {
    if (leafCount === leafI.length) {
      leafI = growInt(leafI);
      leafJ = growInt(leafJ);
      const sizes = new Uint8Array(leafSize.length * 2);
      sizes.set(leafSize);
      leafSize = sizes;
    }
    leafI[leafCount] = i;
    leafJ[leafCount] = j;
    leafSize[leafCount] = s;
    corner(i, j);
    corner(i + s, j);
    corner(i, j + s);
    corner(i + s, j + s);
    return leafCount++;
  };
  const rampBends = (i: number, j: number, s: number) => {
    const x0 = i / 2 - HALF;
    const n0 = j / 2 - HALF;
    const step = s / 4;
    if (
      !ramps.near(x0, n0) &&
      !ramps.near(x0 + s / 2, n0) &&
      !ramps.near(x0, n0 + s / 2) &&
      !ramps.near(x0 + s / 2, n0 + s / 2)
    )
      return false;
    // Only raised ground has ramps; the carriageway next to them stays coarse.
    let raised = false;
    for (let v = 0; v <= 2 && !raised; v++) {
      const row = j + Math.min(s - 1, (v * s) / 2);
      for (let u = 0; u <= 2; u++) raised ||= classes[classAt(row, (x0 + u * step) * 100)]!.raised;
    }
    if (!raised) return false;
    const r00 = ramps.raise(x0, n0);
    const gx = (ramps.raise(x0 + s / 2, n0) - r00) / 2;
    const gn = (ramps.raise(x0, n0 + s / 2) - r00) / 2;
    let lo = 0;
    let hi = 0;
    for (let v = 0; v <= 2; v++) {
      for (let u = 0; u <= 2; u++) {
        const r = ramps.raise(x0 + u * step, n0 + v * step) - r00 - gx * u - gn * v;
        lo = Math.min(lo, r);
        hi = Math.max(hi, r);
      }
    }
    return hi - lo > 0.008;
  };
  /** Whatever goes on beyond the edge meets it every metre, where the terrain has its samples, so both have the same line. */
  const onEdge = (i: number, j: number, s: number) => i === 0 || j === 0 || i + s === FINE || j + s === FINE;
  const splits = (i: number, j: number, s: number) => {
    if (s === 1) return false;
    if (s > 2 && onEdge(i, j, s)) return true;
    const row = SOUTH - j / 2;
    return (
      spread(terrain, WEST + i / 2, row, s / 2, ground, STREET) > MAX_SPREAD ||
      (s > 2 && spread(terrain, WEST + i / 2, row, s / 2, ground, COURT) > MAX_SPREAD * COURT_SLACK) ||
      rampBends(i, j, s)
    );
  };
  const subdivide = (i: number, j: number, s: number, block: number) => {
    const h = s / 2;
    for (let q = 0; q < 4; q++) {
      const ci = i + (q & 1) * h;
      const cj = j + (q >> 1) * h;
      if (splits(ci, cj, h)) {
        subdivide(ci, cj, h, block);
        continue;
      }
      const leaf = addLeaf(ci, cj, h);
      for (let v = cj & 7; v < (cj & 7) + h; v++) {
        for (let u = ci & 7; u < (ci & 7) + h; u++) blocks[block * 64 + v * 8 + u] = leaf;
      }
    }
  };
  for (let r = 0; r < TOPS; r++) {
    if ((r & 3) === 3) yield;
    for (let c = 0; c < TOPS; c++) {
      const i = c * TOP;
      const j = r * TOP;
      let split: boolean;
      if (topHead[r * TOPS + c]! >= 0) split = splits(i, j, TOP);
      else {
        const cls = classAt(j, (lineX[i]! + lineX[i + TOP]!) / 2);
        const bound = classes[cls]!.court ? MAX_DEVIATION * COURT_SLACK : MAX_DEVIATION;
        split =
          onEdge(i, j, TOP) ||
          (cls !== 0 && (quadDeviation(terrain, WEST + i / 2, SOUTH - j / 2, TOP / 2) > bound || rampBends(i, j, TOP)));
      }
      if (!split) {
        top[r * TOPS + c] = addLeaf(i, j, TOP);
        continue;
      }
      if (blockCount * 64 + 64 > blocks.length) blocks = growInt(blocks);
      top[r * TOPS + c] = ~blockCount;
      subdivide(i, j, TOP, blockCount++);
    }
  }
  const leafAt = (i: number, j: number) => {
    const l = top[(j >> 3) * TOPS + (i >> 3)]!;
    return l >= 0 ? l : blocks[~l * 64 + (j & 7) * 8 + (i & 7)]!;
  };

  // ---- cut the edges by the cells ----
  const alias = new Map<number, number>();
  const pieceHead = new Int32Array(leafCount).fill(-1);
  let pieces = new Int32Array(edgeCount * 12 + 64);
  let pieceCount = 0;
  const nodeHead = new Int32Array(leafCount).fill(-1);
  let nodes = new Int32Array(edgeCount * 8 + 64);
  let nodeCount = 0;
  const addPiece = (leaf: number, a: number, b: number, l: number, r: number) => {
    if (pieceCount * 4 + 4 > pieces.length) pieces = growInt(pieces);
    pieces[pieceCount * 4] = a;
    pieces[pieceCount * 4 + 1] = b;
    pieces[pieceCount * 4 + 2] = l * 65536 + r;
    pieces[pieceCount * 4 + 3] = pieceHead[leaf]!;
    pieceHead[leaf] = pieceCount++;
  };
  /** Sides: 0 south, 1 east, 2 north, 3 west. */
  const addNode = (leaf: number, side: number, vertex: number) => {
    if (nodeCount * 3 + 3 > nodes.length) nodes = growInt(nodes);
    nodes[nodeCount * 3] = vertex;
    nodes[nodeCount * 3 + 1] = side;
    nodes[nodeCount * 3 + 2] = nodeHead[leaf]!;
    nodeHead[leaf] = nodeCount++;
  };
  const inside = (px: number, pn: number) => Math.abs(px) < EDGE && Math.abs(pn) < EDGE;
  for (let e = 0; e < edgeCount; e++) {
    if ((e & 2047) === 2047) yield;
    const a = ea[e]!;
    const b = eb[e]!;
    const ax = x[a]!;
    const an = n[a]!;
    const dx = x[b]! - ax;
    const dn = n[b]! - an;
    let from = a;
    let leaf: number;
    if (inside(ax, an)) leaf = leafAt(fineX(ax), fineN(an));
    else {
      const tx = dx > 0 ? (-EDGE - ax) / dx : dx < 0 ? (EDGE - ax) / dx : Math.abs(ax) < EDGE ? -Infinity : Infinity;
      const tn = dn > 0 ? (-EDGE - an) / dn : dn < 0 ? (EDGE - an) / dn : Math.abs(an) < EDGE ? -Infinity : Infinity;
      const t = Math.max(tx, tn);
      if (!(t > 0 && t < 1)) continue;
      const vertical = tx > tn;
      const px = vertical ? -Math.sign(dx) * EDGE : ax + dx * t;
      const pn = vertical ? an + dn * t : -Math.sign(dn) * EDGE;
      if (Math.abs(px) > EDGE || Math.abs(pn) > EDGE) continue;
      from = addVertex(px, pn);
      leaf = leafAt(fineX(px), fineN(pn));
      addNode(leaf, vertical ? (dx > 0 ? 3 : 1) : dn > 0 ? 0 : 2, from);
    }
    for (;;) {
      const i = leafI[leaf]!;
      const j = leafJ[leaf]!;
      const s = leafSize[leaf]!;
      const tx = dx > 0 ? (lineX[i + s]! - ax) / dx : dx < 0 ? (lineX[i]! - ax) / dx : Infinity;
      const tn = dn > 0 ? (lineN[j + s]! - an) / dn : dn < 0 ? (lineN[j]! - an) / dn : Infinity;
      const t = Math.min(tx, tn);
      if (t >= 1) {
        addPiece(leaf, from, b, left[e]!, right[e]!);
        break;
      }
      const vertical = tx < tn;
      const px = vertical ? lineX[dx > 0 ? i + s : i]! : ax + dx * t;
      const pn = vertical ? an + dn * t : lineN[dn > 0 ? j + s : j]!;
      const v = addVertex(px, pn);
      const side = vertical ? (dx > 0 ? 1 : 3) : dn > 0 ? 2 : 0;
      addPiece(leaf, from, v, left[e]!, right[e]!);
      addNode(leaf, side, v);

      // Merge with a vertex a few millimetres away instead of leaving a needle.
      if (Math.abs(px - x[from]!) + Math.abs(pn - n[from]!) < 0.6) alias.set(v, from);
      else if (Math.abs(px - x[b]!) + Math.abs(pn - n[b]!) < 0.6) alias.set(v, b);
      else {
        const ci = Math.round((px + HALF * 100 - 0.5) / 50);
        const cj = Math.round((pn + HALF * 100 - 0.37) / 50);
        const c = lattice[Math.min(FINE, Math.max(0, cj)) * (FINE + 1) + Math.min(FINE, Math.max(0, ci))]!;
        if (c && Math.abs(px - x[c - 1]!) + Math.abs(pn - n[c - 1]!) < 0.6) alias.set(v, c - 1);
      }

      const ni = vertical ? (dx > 0 ? i + s : i - 1) : Math.min(i + s - 1, Math.max(i, fineX(px)));
      const nj = vertical ? Math.min(j + s - 1, Math.max(j, fineN(pn))) : dn > 0 ? j + s : j - 1;
      if (ni < 0 || nj < 0 || ni >= FINE || nj >= FINE) break;
      leaf = leafAt(ni, nj);
      addNode(leaf, side ^ 2, v);
      from = v;
    }
  }
  const resolve = (v: number) => {
    for (let w = alias.get(v); w !== undefined; w = alias.get(v)) v = w;
    return v;
  };

  // ---- triangulate each cell ----
  let triangles = new Int32Array(leafCount * 12 + 64);
  let triangleFace = new Int32Array(leafCount * 4 + 64);
  let triangleCount = 0;
  const leafStart = new Int32Array(leafCount + 1);
  const regions = new Regions(leafCount * 2);
  const emit = (a: number, b: number, c: number, face: number) => {
    if (triangleCount * 3 + 3 > triangles.length) triangles = growInt(triangles);
    if (triangleCount === triangleFace.length) triangleFace = growInt(triangleFace);
    triangles[triangleCount * 3] = a;
    triangles[triangleCount * 3 + 1] = b;
    triangles[triangleCount * 3 + 2] = c;
    triangleFace[triangleCount++] = face;
  };

  const triangulator = new Triangulator();
  const fill = (loop: readonly number[], face: number) => {
    triangulator.run(loop, x, n);
    const { out } = triangulator;
    for (let k = 0; k < out.length; k += 3) emit(loop[out[k]!]!, loop[out[k + 1]!]!, loop[out[k + 2]!]!, face);
  };

  /** Triples from, to, face along the edge of the square. */
  const borderPieces: number[] = [];
  /**
   * Pairs other end, face: what lies on the first side seen of each grid line piece, by its western or southern vertex
   * and direction. Pieces bent by a merged vertex can share both, those go to `bent`.
   */
  const lines = new Int32Array(vertexCount * 4).fill(-1);
  const bent = new Map<number, number>();
  /** Grid line pieces that a border was merged onto: class inside the cell that knows, and beyond it. */
  const claimedLines = new Map<number, number>();
  /**
   * Continues the face across the grid line u -> v into the neighbouring cell. claim is set when a border runs along
   * the line: class on this side * 65536 + class on the other.
   */
  const crossLine = (u: number, v: number, face: number, onBorder: boolean, claim: number) => {
    const horizontal = Math.abs(x[v]! - x[u]!) > Math.abs(n[v]! - n[u]!);
    const forward = horizontal ? x[u]! < x[v]! : n[u]! < n[v]!;
    const first = forward ? u : v;
    const last = forward ? v : u;
    const slot = first * 4 + (horizontal ? 0 : 2);
    let other = -1;
    if (lines[slot]! < 0) {
      lines[slot] = last;
      lines[slot + 1] = face;
    } else if (lines[slot] === last) other = lines[slot + 1]!;
    else {
      const key = first * vertexCount + last;
      other = bent.get(key) ?? -1;
      if (other < 0) bent.set(key, face);
    }
    if (claim >= 0 && other < 0) claimedLines.set(first * vertexCount + last, claim);
    else if (other >= 0) {
      const earlier = claim >= 0 || claimedLines.size === 0 ? undefined : claimedLines.get(first * vertexCount + last);
      if (claim < 0 && earlier === undefined) regions.join(other, face);
      else {
        const here = earlier === undefined ? claim >>> 16 : earlier & 65535;
        const there = earlier === undefined ? claim & 65535 : earlier >>> 16;
        regions.addBorder(u, v, face, other, here, there, Math.hypot(x[v]! - x[u]!, n[v]! - n[u]!));
      }
    }
    if (!onBorder) return;
    if ((x[u] === x[v] && Math.abs(x[u]!) === EDGE) || (n[u] === n[v] && Math.abs(n[u]!) === EDGE))
      borderPieces.push(u, v, face);
  };
  const outline: number[] = [];
  /** Position along the side of each outline vertex, for sorting. */
  const nodeKeys: number[] = [];
  const local = new Int32Array(vertexCount).fill(-1);
  const vertices: number[] = [];
  const outHead: number[] = [];
  const halfFrom: number[] = [];
  const halfTo: number[] = [];
  const halfClass: number[] = [];
  const halfNext: number[] = [];
  const halfFace: number[] = [];
  const localId = (v: number) => {
    if (local[v]! < 0) {
      local[v] = vertices.length;
      vertices.push(v);
      outHead.push(-1);
    }
    return local[v]!;
  };
  const addHalf = (from: number, to: number, cls: number) => {
    const u = localId(from);
    halfNext.push(outHead[u]!);
    outHead[u] = halfFrom.length;
    halfFrom.push(from);
    halfTo.push(to);
    halfClass.push(cls);
    halfFace.push(-1);
  };
  /** Monotonic in the angle of (dx, dn), 0 to 4. */
  const pseudoAngle = (dx: number, dn: number) => {
    const p = dx / (Math.abs(dx) + Math.abs(dn));
    return dn < 0 ? 3 + p : 1 - p;
  };

  for (let leaf = 0; leaf < leafCount; leaf++) {
    if ((leaf & 1023) === 1023) yield;
    leafStart[leaf] = triangleCount;
    const i = leafI[leaf]!;
    const j = leafJ[leaf]!;
    const s = leafSize[leaf]!;

    outline.length = 0;
    const firstPiece = pieceHead[leaf]!;
    for (let side = 0; side < 4; side++) {
      const start = outline.length;
      for (let k = 0; k < s; k++) {
        const li = side === 0 ? i + k : side === 1 ? i + s : side === 2 ? i + s - k : i;
        const lj = side === 0 ? j : side === 1 ? j + k : side === 2 ? j + s : j + s - k;
        const id = lattice[lj * (FINE + 1) + li]!;
        if (id) outline.push(id - 1);
      }
      if (nodeHead[leaf]! < 0) continue;
      const axis = side & 1 ? n : x;
      const sign = side < 2 ? 1 : -1;
      nodeKeys.length = 0;
      for (let k = start; k < outline.length; k++) nodeKeys.push(axis[outline[k]!]! * sign);
      for (let k = nodeHead[leaf]!; k >= 0; k = nodes[k * 3 + 2]!) {
        if (nodes[k * 3 + 1] !== side) continue;
        const v = nodes[k * 3]!;
        const key = axis[v]! * sign;
        let at = outline.length;
        while (at > start + 1 && nodeKeys[at - start - 1]! > key) at--;
        outline.splice(at, 0, v);
        nodeKeys.splice(at - start, 0, key);
      }
    }
    if (nodeHead[leaf]! >= 0) {
      let kept = 0;
      for (const v of outline) {
        const r = resolve(v);
        if (kept === 0 || outline[kept - 1] !== r) outline[kept++] = r;
      }
      while (kept > 1 && outline[kept - 1] === outline[0]) kept--;
      outline.length = kept;
    }

    const onBorder = i === 0 || j === 0 || i + s === FINE || j + s === FINE;
    if (firstPiece < 0) {
      const face = regions.addFace((s * 50) ** 2, classAt(j, (lineX[i]! + lineX[i + s]!) / 2));
      if (outline.length === 4) {
        quadDiagonal = 0;
        if (s > 1) quadDeviation(terrain, WEST + i / 2, SOUTH - j / 2, s / 2);
        const [sw, se, ne, nw] = outline as [number, number, number, number];
        if (quadDiagonal === 0) {
          emit(sw, se, ne, face);
          emit(sw, ne, nw, face);
        } else {
          emit(sw, se, nw, face);
          emit(se, ne, nw, face);
        }
      } else fill(outline, face);
      for (let k = 0; k < outline.length; k++)
        crossLine(outline[k]!, outline[(k + 1) % outline.length]!, face, onBorder, -1);
      continue;
    }

    vertices.length = outHead.length = halfFrom.length = halfTo.length = 0;
    halfClass.length = halfNext.length = halfFace.length = 0;
    for (let k = 0; k < outline.length; k++) addHalf(outline[k]!, outline[(k + 1) % outline.length]!, -1);
    const rim = outline.length;
    for (let k = firstPiece; k >= 0; k = pieces[k * 4 + 3]!) {
      const sides = pieces[k * 4 + 2]!;
      const from = resolve(pieces[k * 4]!);
      const to = resolve(pieces[k * 4 + 1]!);
      if (from === to) continue;
      const l = sides >>> 16;
      const r = sides & 65535;
      // Merged onto the outline: not a border inside this cell, but one with the cell next door.
      let onRim = false;
      for (let h = local[from]! < 0 ? -1 : outHead[local[from]!]!; h >= 0; h = halfNext[h]!) {
        if (h < rim && halfTo[h] === to) {
          halfClass[h] = l * 65536 + r;
          onRim = true;
        }
      }
      for (let h = local[to]! < 0 ? -1 : outHead[local[to]!]!; h >= 0; h = halfNext[h]!) {
        if (h < rim && halfTo[h] === from) {
          halfClass[h] = r * 65536 + l;
          onRim = true;
        }
      }
      if (onRim) continue;
      addHalf(from, to, l);
      addHalf(to, from, r);
    }

    const loops: number[][] = [];
    const loopFace: number[] = [];
    const loopArea: number[] = [];
    for (let h0 = 0; h0 < halfFrom.length; h0++) {
      if (halfFace[h0]! >= 0) continue;
      const loop: number[] = [];
      let area = 0;
      for (let h = h0; halfFace[h]! < 0;) {
        halfFace[h] = loops.length;
        const u = halfFrom[h]!;
        const v = halfTo[h]!;
        loop.push(u);
        const ex = x[v]! - x[u]!;
        const en = n[v]! - n[u]!;
        area += (x[u]! - x[halfFrom[h0]!]!) * en - (n[u]! - n[halfFrom[h0]!]!) * ex;
        // The next side of the face on our left is the first one clockwise from the way we came.
        const candidates = outHead[local[v]!]!;
        let best = candidates;
        if (halfNext[candidates]! >= 0) {
          const back = pseudoAngle(-ex, -en);
          let turn = Infinity;
          for (let g = candidates; g >= 0; g = halfNext[g]!) {
            const w = halfTo[g]!;
            let d = back - pseudoAngle(x[w]! - x[v]!, n[w]! - n[v]!);
            if (d < 0) d += 4;
            if (w === u) d = 5;
            if (d < turn) {
              turn = d;
              best = g;
            }
          }
        }
        h = best;
      }
      loops.push(loop);
      loopArea.push(area / 2);
      // Every edge in the cell may have been merged into one of its corners; then only the centre knows its class.
      const hint = halfFrom.length > rim ? -1 : classAt(j + (s >> 1), (lineX[i]! + lineX[i + s]!) / 2);
      loopFace.push(regions.addFace(area / 2, hint));
    }

    for (let k = 0; k < loops.length; k++) {
      if (loopArea[k]! >= 0) continue;
      // A closed border floating inside the cell is a hole in the smallest face around it.
      const v = loops[k]![0]!;
      let host = -1;
      for (let m = 0; m < loops.length; m++) {
        if (loopArea[m]! <= -loopArea[k]! || (host >= 0 && loopArea[m]! >= loopArea[host]!)) continue;
        if (contains(loops[m]!, x[v]!, n[v]!, x, n)) host = m;
      }
      if (host < 0) continue;
      regions.join(loopFace[host]!, loopFace[k]!);
      loops[host] = bridgeHole(loops[host]!, loops[k]!, x, n);
    }

    for (let k = 0; k < loops.length; k++) if (loopArea[k]! > 0) fill(loops[k]!, loopFace[k]!);
    for (let h = rim; h < halfFrom.length; h += 2) {
      const from = halfFrom[h]!;
      const to = halfTo[h]!;
      const length = Math.hypot(x[to]! - x[from]!, n[to]! - n[from]!);
      regions.addBorder(
        from,
        to,
        loopFace[halfFace[h]!]!,
        loopFace[halfFace[h + 1]!]!,
        halfClass[h]!,
        halfClass[h + 1]!,
        length,
      );
    }
    for (let h = 0; h < rim; h++) crossLine(halfFrom[h]!, halfTo[h]!, loopFace[halfFace[h]!]!, onBorder, halfClass[h]!);
    for (const v of vertices) local[v] = -1;
  }
  leafStart[leafCount] = triangleCount;

  // ---- one class per region, however many cells it spans ----
  yield;
  yield* regions.classify();
  const triangleClass = new Uint16Array(triangleCount);
  for (let t = 0; t < triangleCount; t++) triangleClass[t] = regions.classOf(triangleFace[t]!);
  yield;
  const kerbList: number[] = [];
  const { borderCount, borders } = regions;
  for (let k = 0; k < borderCount; k++) {
    if ((k & 32767) === 32767) yield;
    const l = regions.classOf(borders[k * 4 + 2]!);
    const r = regions.classOf(borders[k * 4 + 3]!);
    if (classes[l]!.raised === classes[r]!.raised) continue;
    if (classes[l]!.raised) kerbList.push(borders[k * 4]!, borders[k * 4 + 1]!, r);
    else kerbList.push(borders[k * 4 + 1]!, borders[k * 4]!, l);
  }
  yield;
  for (let k = 0; k < borderPieces.length; k += 3) {
    const u = borderPieces[k]!;
    const v = borderPieces[k + 1]!;
    if (x[u] === x[v] ? (x[u]! > 0 ? joined.east : joined.west) : n[u]! > 0 ? joined.north : joined.south) continue;
    if (classes[regions.classOf(borderPieces[k + 2]!)]!.raised) kerbList.push(u, v, BEYOND);
  }
  yield;

  // ---- heights ----
  const bridges = (streets.decks ?? []).map((deck) => new DeckHeights(deck, 0, 0));
  const low = new Float32Array(vertexCount);
  const high = new Float32Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    if ((v & 32767) === 32767) yield;
    const vx = (x[v]! /= 100);
    const vn = (n[v]! /= 100);
    // The bank is as high as the road at the ends of a bridge, and its paving would come out of it.
    let over = Infinity;
    for (const bridge of bridges) over = Math.min(over, bridge.over(vx, -vn));
    low[v] = Math.min(sampleTerrain(terrain, vx, -vn), over - 0.02);
    high[v] = Math.min(low[v]! + ramps.raise(vx, vn), over - KERB);
  }

  return {
    terrain,
    classes,
    ramps,
    vertexCount,
    x,
    n,
    low,
    high,
    triangleCount,
    triangles,
    triangleClass,
    leafCount,
    leafI,
    leafJ,
    leafSize,
    leafStart,
    top,
    blocks,
    kerbCount: kerbList.length / 3,
    kerbs: Int32Array.from(kerbList),
    raised: Uint8Array.from(classes, (c) => Number(c.raised)),
  };
}

function contains(loop: readonly number[], px: number, pn: number, x: Float64Array, n: Float64Array): boolean {
  let odd = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i]!;
    const b = loop[j]!;
    if (n[a]! > pn !== n[b]! > pn && px < ((x[b]! - x[a]!) * (pn - n[a]!)) / (n[b]! - n[a]!) + x[a]!) odd = !odd;
  }
  return odd;
}

/** What `meshHeight` needs of a mesh. */
export interface HeightMesh extends Pick<
  GroundMesh,
  "triangles" | "triangleClass" | "raised" | "leafStart" | "top" | "blocks" | "low" | "high"
> {
  x: Float64Array | Float32Array;
  n: Float64Array | Float32Array;
}

/** Height of the surface at a point of the square, metres. */
export function meshHeight(mesh: HeightMesh, x: number, n: number): number {
  const { triangles, triangleClass, raised, leafStart, x: vx, n: vn } = mesh;
  const i = fineX(x * 100);
  const j = fineN(n * 100);
  let leaf = mesh.top[(j >> 3) * TOPS + (i >> 3)]!;
  if (leaf < 0) leaf = mesh.blocks[~leaf * 64 + (j & 7) * 8 + (i & 7)]!;
  let best = -Infinity;
  let height = 0;
  for (let t = leafStart[leaf]!, end = leafStart[leaf + 1]!; t < end; t++) {
    const a = triangles[t * 3]!;
    const b = triangles[t * 3 + 1]!;
    const c = triangles[t * 3 + 2]!;
    const ax = vx[a]!;
    const an = vn[a]!;
    const ux = vx[b]! - ax;
    const un = vn[b]! - an;
    const wx = vx[c]! - ax;
    const wn = vn[c]! - an;
    const area = ux * wn - un * wx;
    if (area <= 0) continue;
    const v = ((x - ax) * wn - (n - an) * wx) / area;
    const w = (ux * (n - an) - un * (x - ax)) / area;
    const u = 1 - v - w;
    const margin = Math.min(u, v, w);
    if (margin <= best) continue;
    best = margin;
    const y = raised[triangleClass[t]!] ? mesh.high : mesh.low;
    height = y[a]! * u + y[b]! * v + y[c]! * w;
    if (margin >= 0) break;
  }
  return height;
}
