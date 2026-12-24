import { HALF, type StreetsFile, type Terrain, sampleTerrain } from "@arraona/shared";
import { deckCollision } from "./decks";
import { fenceCollision } from "./fences";
import { type Apron, buildApron, rimHeight, rimOf } from "./ground/geometry/apron";
import { ALONE, type GroundMesh, type HeightMesh, buildMesh, meshHeight } from "./ground/geometry/mesh";
import type { Steps } from "@arraona/world";

/** The triangulated ground of a cell, shared by rendering, collision and lookups. */
export interface Ground {
  mesh: GroundMesh;
  apron: Apron;
}

interface GroundCollision {
  positions: Float32Array;
  indices: Uint32Array;
}

/** The part of the ground that the running game keeps, to answer how high it is. */
export interface Heights {
  mesh: HeightMesh;
  /** Ground just around the cell. */
  rim: Float32Array;
}

export function* buildGround(terrain: Terrain, streets: StreetsFile, joined = ALONE): Steps<Ground> {
  const mesh = yield* buildMesh(terrain, streets, joined);
  return { mesh, apron: buildApron(terrain, joined) };
}

/** A copy without what lookups do not read, so that it can go to another thread while this one builds on. */
export function heightsOf({ mesh }: Ground): Heights {
  const { vertexCount, triangleCount } = mesh;
  return {
    mesh: {
      triangles: mesh.triangles.slice(0, triangleCount * 3),
      triangleClass: mesh.triangleClass.slice(),
      raised: mesh.raised.slice(),
      leafStart: mesh.leafStart.slice(),
      top: mesh.top.slice(),
      blocks: mesh.blocks.slice(),
      low: mesh.low.slice(),
      high: mesh.high.slice(),
      x: Float32Array.from(mesh.x.subarray(0, vertexCount)),
      n: Float32Array.from(mesh.n.subarray(0, vertexCount)),
    },
    rim: rimOf(mesh.terrain),
  };
}

/** Height of the visible ground at a point of the cell, kerbs included, or just around it. */
export function heightAt({ mesh, rim }: Heights, x: number, z: number): number {
  return Math.abs(x) < HALF && Math.abs(z) < HALF ? meshHeight(mesh, x, -z) : rimHeight(rim, x, z);
}

const BEVEL = 0.07;
/** Needles thinner than this, in square metres, only upset the physics engine. */
const MIN_DOUBLE_AREA = 4e-6;

/**
 * Triangles of the whole square: all surfaces, the ground under buildings, sloped kerb faces and the apron, welded,
 * and then the bridges and fences.
 * Raised kerb vertices step back from the edge so a wheel meets a slope instead of a wall.
 */
export function* buildCollision(
  { mesh, apron }: Ground,
  { decks = [], fences = [] }: Pick<StreetsFile, "decks" | "fences"> = {},
): Steps<GroundCollision> {
  const ground = (px: number, pz: number) => sampleTerrain(mesh.terrain, px, pz);
  const built = [...decks.map((deck) => deckCollision(deck, ground)), fenceCollision(fences, ground)];
  const { triangles, triangleClass, triangleCount, classes, kerbs, kerbCount, vertexCount, x, n, low, high } = mesh;

  const backX = new Float32Array(vertexCount);
  const backN = new Float32Array(vertexCount);
  for (let k = 0; k < kerbCount; k++) {
    const a = kerbs[k * 3]!;
    const b = kerbs[k * 3 + 1]!;
    const dx = x[b]! - x[a]!;
    const dn = n[b]! - n[a]!;
    const length = Math.hypot(dx, dn);
    for (const v of [a, b]) {
      backX[v]! -= dn / length;
      backN[v]! += dx / length;
    }
  }
  for (let v = 0; v < vertexCount; v++) {
    const length = Math.hypot(backX[v]!, backN[v]!);
    if (length < 1e-6) continue;
    backX[v]! *= BEVEL / length;
    backN[v]! *= BEVEL / length;
  }
  // A thin triangle behind the kerb must not turn over: halve the step of its corners until none does.
  for (let pass = 0; pass < 8; pass++) {
    yield;
    let flipped = false;
    for (let t = 0; t < triangleCount; t++) {
      if (!classes[triangleClass[t]!]!.raised) continue;
      const a = triangles[t * 3]!;
      const b = triangles[t * 3 + 1]!;
      const c = triangles[t * 3 + 2]!;
      if (!(backX[a] || backN[a] || backX[b] || backN[b] || backX[c] || backN[c])) continue;
      const before = (x[b]! - x[a]!) * (n[c]! - n[a]!) - (n[b]! - n[a]!) * (x[c]! - x[a]!);
      const ax = x[a]! + backX[a]!;
      const an = n[a]! + backN[a]!;
      const after =
        (x[b]! + backX[b]! - ax) * (n[c]! + backN[c]! - an) - (n[b]! + backN[b]! - an) * (x[c]! + backX[c]! - ax);
      if (after > before * 0.1) continue;
      flipped = true;
      for (const v of [a, b, c]) {
        backX[v] = pass === 7 ? 0 : backX[v]! / 2;
        backN[v] = pass === 7 ? 0 : backN[v]! / 2;
      }
    }
    if (!flipped) break;
  }

  const lowId = new Int32Array(vertexCount).fill(-1);
  const highId = new Int32Array(vertexCount).fill(-1);
  const positions = new Float32Array(
    built.reduce((sum, part) => sum + part.positions.length, vertexCount * 6 + apron.positions.length),
  );
  const indices = new Uint32Array(
    built.reduce((sum, part) => sum + part.indices.length, (triangleCount + kerbCount * 2) * 3 + apron.indices.length),
  );
  let vertices = 0;
  let used = 0;
  const add = (px: number, y: number, pn: number) => {
    positions[vertices * 3] = px;
    positions[vertices * 3 + 1] = y;
    positions[vertices * 3 + 2] = -pn;
    return vertices++;
  };
  const flush = (v: number) => (lowId[v]! >= 0 ? lowId[v]! : (lowId[v] = add(x[v]!, low[v]!, n[v]!)));
  const raised = (v: number) =>
    highId[v]! >= 0 ? highId[v]! : (highId[v] = add(x[v]! + backX[v]!, high[v]!, n[v]! + backN[v]!));
  for (let t = 0; t < triangleCount; t++) {
    if ((t & 65535) === 65535) yield;
    const id = classes[triangleClass[t]!]!.raised ? raised : flush;
    const a = id(triangles[t * 3]!);
    const b = id(triangles[t * 3 + 1]!);
    const c = id(triangles[t * 3 + 2]!);
    const doubleArea =
      (positions[b * 3]! - positions[a * 3]!) * (positions[c * 3 + 2]! - positions[a * 3 + 2]!) -
      (positions[b * 3 + 2]! - positions[a * 3 + 2]!) * (positions[c * 3]! - positions[a * 3]!);
    if (Math.abs(doubleArea) < MIN_DOUBLE_AREA) continue;
    indices[used++] = a;
    indices[used++] = b;
    indices[used++] = c;
  }
  for (let k = 0; k < kerbCount; k++) {
    const a = kerbs[k * 3]!;
    const b = kerbs[k * 3 + 1]!;
    indices.set([flush(a), flush(b), raised(b), flush(a), raised(b), raised(a)], used);
    used += 6;
  }
  yield;
  for (const part of [apron, ...built]) {
    for (const v of part.indices) indices[used++] = vertices + v;
    positions.set(part.positions, vertices * 3);
    vertices += part.positions.length / 3;
  }
  return { positions: positions.slice(0, vertices * 3), indices: indices.slice(0, used) };
}
