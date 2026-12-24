import { CHUNK, HALF, sampleTerrain, type SurfaceMaterial } from "@arraona/shared";
import type { Apron } from "./apron";
import type { Lanes } from "../lanes";
import { type GroundMesh, meshHeight } from "./mesh";
import type { Steps } from "@arraona/world";

/** Buffers of one draw call. */
export interface Part {
  positions: Float32Array;
  /** Normalised, four per vertex to keep the buffer aligned. */
  normals: Int16Array;
  uvs: Float32Array;
  /** Lane coordinate and weight, asphalt only. */
  lanes?: Float32Array;
  indices: Uint32Array;
}

export const MATERIALS = [
  "asphalt",
  "panot",
  "stone",
  "cobble",
  "concrete",
  "soil",
  "grass",
] as const satisfies readonly SurfaceMaterial[];

/** Chunks per group side: busy materials cull in 250 m groups, the rest in 500 m ones. */
const GROUPING: Record<SurfaceMaterial | "kerb", number> = {
  asphalt: 2,
  panot: 2,
  kerb: 2,
  stone: 4,
  cobble: 4,
  concrete: 4,
  soil: 4,
  grass: 4,
};
/** Groups per side for the smallest ones. */
const SPAN = Math.ceil((2 * HALF) / (2 * CHUNK));
const groupOf = (layer: SurfaceMaterial | "kerb", x: number, n: number) => {
  const size = GROUPING[layer] * CHUNK;
  const count = Math.ceil((2 * HALF) / size);
  const i = Math.min(count - 1, Math.max(0, Math.floor((x + HALF) / size)));
  const j = Math.min(count - 1, Math.max(0, Math.floor((n + HALF) / size)));
  return j * SPAN + i;
};
const GROUPS = SPAN * SPAN;

/** Writes the upward normal of the ground at a point. */
function writeNormal(mesh: GroundMesh, x: number, n: number, raised: boolean, out: Int16Array, at: number) {
  const { terrain, ramps } = mesh;
  let gx = (sampleTerrain(terrain, x + 1, -n) - sampleTerrain(terrain, x - 1, -n)) / 2;
  let gn = (sampleTerrain(terrain, x, -n - 1) - sampleTerrain(terrain, x, -n + 1)) / 2;
  if (raised && ramps.near(x, n)) {
    gx += (ramps.raise(x + 0.2, n) - ramps.raise(x - 0.2, n)) / 0.4;
    gn += (ramps.raise(x, n + 0.2) - ramps.raise(x, n - 0.2)) / 0.4;
  }
  const scale = 32767 / Math.hypot(gx, gn, 1);
  out[at] = -gx * scale;
  out[at + 1] = scale;
  out[at + 2] = gn * scale;
}

/**
 * Yields one part per material and group, and nothing in between to take a breath. The paving follows map coordinates,
 * so that it goes on in the next cell: (east, north) is the middle of this one.
 */
export function* buildSurfaces(
  mesh: GroundMesh,
  lanes: Lanes,
  east = 0,
  north = 0,
): Steps<void, { material: SurfaceMaterial; part: Part } | undefined> {
  const { triangles, triangleClass, triangleCount, classes, leafStart, leafCount, leafI, leafJ, x, n, low, high } =
    mesh;
  const materialIndex = classes.map((c) => MATERIALS.indexOf(c.material as (typeof MATERIALS)[number]));
  /** Vertices of raised paving. Ground under buildings starts level with it: footprints do not always reach the paving. */
  const raisedVertex = new Uint8Array(mesh.vertexCount);

  const bucketOf = new Uint16Array(triangleCount);
  const counts = new Int32Array(MATERIALS.length * GROUPS + 1);
  for (let leaf = 0; leaf < leafCount; leaf++) {
    if ((leaf & 16383) === 16383) yield;
    const lx = leafI[leaf]! / 2 - HALF;
    const ln = leafJ[leaf]! / 2 - HALF;
    for (let t = leafStart[leaf]!; t < leafStart[leaf + 1]!; t++) {
      const cls = triangleClass[t]!;
      if (classes[cls]!.raised) for (let c = 0; c < 3; c++) raisedVertex[triangles[t * 3 + c]!] = 1;
      const m = materialIndex[cls]!;
      const bucket = m * GROUPS + groupOf(MATERIALS[m]!, lx, ln);
      bucketOf[t] = bucket;
      counts[bucket + 1]!++;
    }
  }
  for (let b = 1; b < counts.length; b++) counts[b]! += counts[b - 1]!;
  const order = new Int32Array(triangleCount);
  const cursor = counts.slice();
  yield;
  for (let t = 0; t < triangleCount; t++) {
    if ((t & 131071) === 131071) yield;
    order[cursor[bucketOf[t]!]!++] = t;
  }
  yield;
  const slot = new Int32Array(mesh.vertexCount);
  /** Which class and bucket wrote `slot`. */
  const stamp = new Int32Array(mesh.vertexCount).fill(-1);
  for (let bucket = 0; bucket + 1 < counts.length; bucket++) {
    const start = counts[bucket]!;
    const end = counts[bucket + 1]!;
    if (start === end) continue;
    const material = MATERIALS[Math.floor(bucket / GROUPS)]!;
    const indices = new Uint32Array((end - start) * 3);
    const source: number[] = [];
    const sourceClass: number[] = [];
    for (let k = start; k < end; k++) {
      if ((k & 4095) === 4095) yield;
      const t = order[k]!;
      const cls = triangleClass[t]!;
      const key = cls * 1024 + bucket;
      for (let c = 0; c < 3; c++) {
        const v = triangles[t * 3 + c]!;
        if (stamp[v] !== key) {
          stamp[v] = key;
          slot[v] = source.length;
          source.push(v);
          sourceClass.push(cls);
        }
        indices[(k - start) * 3 + c] = slot[v]!;
      }
    }
    const positions = new Float32Array(source.length * 3);
    const normals = new Int16Array(source.length * 4);
    const uvs = new Float32Array(source.length * 2);
    const laneData = material === "asphalt" ? new Float32Array(source.length * 2) : undefined;
    yield;
    for (let i = 0; i < source.length; i++) {
      if ((i & 2047) === 2047) yield;
      const v = source[i]!;
      const cls = classes[sourceClass[i]!]!;
      const vx = x[v]!;
      const vn = n[v]!;
      positions[i * 3] = vx;
      positions[i * 3 + 1] = cls.raised || (sourceClass[i] === 0 && raisedVertex[v]) ? high[v]! : low[v]!;
      positions[i * 3 + 2] = -vn;
      writeNormal(mesh, vx, vn, cls.raised, normals, i * 4);
      const cos = Math.cos(cls.axis);
      const sin = Math.sin(cls.axis);
      uvs[i * 2] = (vx + east) * cos + (vn + north) * sin;
      uvs[i * 2 + 1] = (vn + north) * cos - (vx + east) * sin;
      if (laneData) {
        lanes.locate(vx, vn);
        laneData[i * 2] = lanes.u;
        laneData[i * 2 + 1] = lanes.weight;
      }
    }
    yield { material, part: { positions, normals, uvs, lanes: laneData, indices } };
  }
}

const KERB_WIDTH = 0.15;
/** Kerbstones stand slightly proud of the paving behind them. */
const LIFT = 0.004;
/** Outward offset, height above the raised ground, and how much the normal leans outwards. */
const PROFILE = [
  [-KERB_WIDTH, LIFT, 0],
  [0, LIFT, 0],
  [0.014, LIFT - 0.014, 1],
] as const;
const FOOT = 0.02;
const MAX_SPAN = 12;
const RINGS = PROFILE.length + 1;

/** Granite kerbstones along every border between raised and flush ground. uv is metres along and around the stone. */
export function* buildKerbs(mesh: GroundMesh): Steps<Part[]> {
  const { kerbs, kerbCount, x, n, low, high, vertexCount } = mesh;
  const sumX = new Float32Array(vertexCount);
  const sumN = new Float32Array(vertexCount);
  const degree = new Uint8Array(vertexCount);
  const following = new Int32Array(vertexCount).fill(-1);
  const preceded = new Uint8Array(kerbCount);
  const visible: number[] = [];
  for (let k = 0; k < kerbCount; k++) {
    if ((k & 16383) === 16383) yield;
    // Class 0 beyond the kerb: the paving meets a wall.
    if (kerbs[k * 3 + 2] === 0) continue;
    visible.push(k);
    const a = kerbs[k * 3]!;
    const b = kerbs[k * 3 + 1]!;
    const dx = x[b]! - x[a]!;
    const dn = n[b]! - n[a]!;
    const length = Math.hypot(dx, dn);
    for (const v of [a, b]) {
      sumX[v]! += dn / length;
      sumN[v]! -= dx / length;
      degree[v]!++;
    }
    following[a] = k;
  }
  for (const k of visible) {
    const next = following[kerbs[k * 3 + 1]!]!;
    if (next >= 0) preceded[next] = 1;
  }

  // Pieces cut by the mesh grid are joined again while they stay straight: pairs of first and last vertex.
  const spans: number[] = [];
  const spanStart: number[] = [];
  const done = new Uint8Array(kerbCount);
  const follow = (first: number) => {
    let along = 0;
    let k = first;
    while (k >= 0 && !done[k]) {
      const a = kerbs[k * 3]!;
      let length = 0;
      let b = a;
      const inside: number[] = [];
      for (;;) {
        const next = kerbs[k * 3 + 1]!;
        if (b !== a) {
          const reach = Math.hypot(x[next]! - x[a]!, n[next]! - n[a]!);
          inside.push(b);
          if (reach > MAX_SPAN || degree[b] !== 2 || !inside.every((v) => onLine(v, a, next, reach))) break;
        }
        done[k] = 1;
        length = Math.hypot(x[next]! - x[a]!, n[next]! - n[a]!);
        b = next;
        k = following[next]!;
        if (k < 0 || done[k]) break;
      }
      spans.push(a, b);
      spanStart.push(along);
      along += length;
    }
  };
  /** The kerb stands LIFT proud of the paving, so it may cut a corner by a little less than that. */
  const onLine = (v: number, a: number, b: number, reach: number) => {
    const dx = x[b]! - x[a]!;
    const dn = n[b]! - n[a]!;
    const rx = x[v]! - x[a]!;
    const rn = n[v]! - n[a]!;
    if (Math.abs(dx * rn - dn * rx) > 0.003 * reach) return false;
    const t = (rx * dx + rn * dn) / (reach * reach);
    return (
      Math.abs(high[a]! + (high[b]! - high[a]!) * t - high[v]!) < 0.003 &&
      Math.abs(low[a]! + (low[b]! - low[a]!) * t - low[v]!) < 0.01
    );
  };
  yield;
  for (const [i, k] of visible.entries()) {
    if ((i & 1023) === 1023) yield;
    if (!preceded[k]) follow(k);
  }
  yield;
  for (const k of visible) follow(k);
  yield;

  const counts = new Int32Array(GROUPS);
  for (let s = 0; s < spans.length; s += 2) counts[groupOf("kerb", x[spans[s]!]!, n[spans[s]!]!)]!++;
  const parts = Array.from(counts, (count) => ({
    positions: new Float32Array(count * RINGS * 2 * 3),
    normals: new Int16Array(count * RINGS * 2 * 4),
    uvs: new Float32Array(count * RINGS * 2 * 2),
    indices: new Uint32Array(count * (RINGS - 1) * 6),
  }));
  const filled = new Int32Array(GROUPS);

  for (let s = 0; s < spanStart.length; s++) {
    if ((s & 1023) === 1023) yield;
    const a = spans[s * 2]!;
    const b = spans[s * 2 + 1]!;
    const along = spanStart[s]!;
    const g = groupOf("kerb", x[a]!, n[a]!);
    const part = parts[g]!;
    const base = filled[g]! * RINGS * 2;
    const dx = x[b]! - x[a]!;
    const dn = n[b]! - n[a]!;
    const length = Math.hypot(dx, dn);
    const ox = dn / length;
    const on = -dx / length;
    for (let end = 0; end < 2; end++) {
      const v = end ? b : a;
      const vx = x[v]!;
      const vn = n[v]!;
      const square = sumX[v]! ** 2 + sumN[v]! ** 2;
      // Mitre, unless the corner is a spike or several kerbs meet here.
      let mx = ox;
      let mn = on;
      const spike = degree[v] === 2 && square <= 0.8;
      // Where stones cannot be mitred they all end in the corner itself, which leaves no slit between them.
      const reach = spike || degree[v]! > 2 ? 0 : 1;
      if (degree[v] === 2 && !spike) {
        mx = (sumX[v]! * 2) / square;
        mn = (sumN[v]! * 2) / square;
      }
      const smooth = degree[v] === 2 && square > 3.4;
      const size = smooth ? Math.sqrt(square) : 1;
      const nx = smooth ? sumX[v]! / size : ox;
      const nn = smooth ? sumN[v]! / size : on;
      const edge = high[v]!;
      const innerWidth = spike ? 0 : KERB_WIDTH;
      const innerX = vx - mx * innerWidth;
      const innerN = vn - mn * innerWidth;
      const behind = meshHeight(mesh, innerX, innerN);
      let around = 0;
      for (let r = 0; r < RINGS; r++) {
        const i = base + end * RINGS + r;
        const foot = r === RINGS - 1;
        const [out, rise, lean] = foot ? [FOOT, 0, 1] : PROFILE[r]!;
        const offset = r === 0 ? -innerWidth : out * reach;
        const top = r === 0 && Math.abs(behind - edge) < 0.05 ? behind : edge;
        part.positions[i * 3] = vx + mx * offset;
        part.positions[i * 3 + 1] = foot ? low[v]! - 0.03 : top + rise;
        part.positions[i * 3 + 2] = -(vn + mn * offset);
        part.normals[i * 4] = nx * lean * 32767;
        part.normals[i * 4 + 1] = (1 - lean) * 32767;
        part.normals[i * 4 + 2] = -nn * lean * 32767;
        part.uvs[i * 2] = along + (end ? length : 0);
        part.uvs[i * 2 + 1] = around;
        around += r === 0 ? KERB_WIDTH : r === 1 ? 0.02 : 0;
        if (r === RINGS - 2) around += edge - low[v]! + 0.016;
      }
    }
    let q = filled[g]! * (RINGS - 1) * 6;
    for (let r = 0; r + 1 < RINGS; r++) {
      const i = base + r;
      const j = base + RINGS + r;
      part.indices[q++] = i;
      part.indices[q++] = i + 1;
      part.indices[q++] = j + 1;
      part.indices[q++] = i;
      part.indices[q++] = j + 1;
      part.indices[q++] = j;
    }
    filled[g]!++;
  }
  return parts.filter((p) => p.indices.length > 0);
}

export function apronPart(mesh: GroundMesh, { positions, indices, skirt }: Apron, east: number, north: number): Part {
  const count = positions.length / 3;
  const normals = new Int16Array(count * 4);
  const uvs = new Float32Array(count * 2);
  for (let v = 0; v < count; v++) {
    const x = positions[v * 3]!;
    const n = -positions[v * 3 + 2]!;
    writeNormal(mesh, x, n, false, normals, v * 4);
    uvs[v * 2] = x + east;
    uvs[v * 2 + 1] = n + north;
  }
  const all = new Uint32Array(indices.length + skirt.length);
  all.set(indices);
  all.set(skirt, indices.length);
  return { positions, normals, uvs, indices: all };
}
