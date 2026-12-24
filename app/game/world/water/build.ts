import { ShapeUtils, Vector2 } from "three";
import { type Terrain, type Water, sampleTerrain } from "../../contracts";
import { type Chunked, chunk } from "../chunked";

/** Longest side of a triangle, metres: the bed is looked up at every corner. */
const DETAIL = 4;

type Corner = [x: number, y: number, z: number];

/** One piece for each sheet of water. uv is the place on the map; data is the depth and how murky it is. */
export function buildWater(water: readonly Water[], terrain: Terrain, east: number, north: number): Chunked | null {
  if (water.length === 0) return null;
  return chunk(
    water.map(({ kind, ring, holes, levels }) => {
      const outline = [ring, ...holes].map((points) =>
        Array.from({ length: points.length / 2 }, (_, i) => new Vector2(points[i * 2]!, points[i * 2 + 1]!)),
      );
      const corners = outline.flat().map(({ x, y }, i): Corner => [x, levels[i]!, y]);
      const positions: number[] = [];
      const indices: number[] = [];
      const known = new Map<string, number>();
      const vertex = (corner: Corner) => {
        const key = `${Math.round(corner[0] * 100)},${Math.round(corner[1] * 100)},${Math.round(corner[2] * 100)}`;
        let id = known.get(key);
        if (id === undefined) {
          known.set(key, (id = positions.length / 3));
          positions.push(...corner);
        }
        return id;
      };
      const split = (a: Corner, b: Corner, c: Corner) => {
        const ab = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const bc = Math.hypot(c[0] - b[0], c[2] - b[2]);
        const ca = Math.hypot(a[0] - c[0], a[2] - c[2]);
        const longest = Math.max(ab, bc, ca);
        if (longest <= DETAIL) {
          indices.push(vertex(a), vertex(b), vertex(c));
          return;
        }
        // Keep the first edge on ties so subdivision and vertex order stay deterministic.
        const p = longest === ab ? a : longest === bc ? b : c;
        const q = longest === ab ? b : longest === bc ? c : a;
        const r = longest === ab ? c : longest === bc ? a : b;
        const middle: Corner = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
        split(p, middle, r);
        split(middle, q, r);
      };
      for (const [i, j, k] of ShapeUtils.triangulateShape(outline[0]!, outline.slice(1)) as [
        number,
        number,
        number,
      ][]) {
        const [a, b, c] = [corners[i]!, corners[j]!, corners[k]!];
        const turn = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        if (turn > 0) split(a, b, c);
        else split(a, c, b);
      }
      const count = positions.length / 3;
      const uvs = new Float32Array(count * 2);
      const data = new Float32Array(count * 2);
      for (let v = 0; v < count; v++) {
        const [x, y, z] = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
        uvs[v * 2] = x + east;
        uvs[v * 2 + 1] = north - z;
        data[v * 2] = Math.max(0, y - sampleTerrain(terrain, x, z));
        data[v * 2 + 1] = kind === "pool" ? 0 : 1;
      }
      return {
        attributes: [
          { name: "position", array: new Float32Array(positions), size: 3 },
          { name: "uv", array: uvs, size: 2 },
          { name: "data", array: data, size: 2 },
        ],
        indices: new Uint32Array(indices),
      };
    }),
  );
}

/** Height of the water at a point of the cell, or -Infinity where there is none. */
export function levelAt(water: readonly Water[], x: number, z: number): number {
  for (const { ring, holes, levels } of water) {
    if (!inside(ring, x, z) || holes.some((hole) => inside(hole, x, z))) continue;
    // A river falls a few centimetres from one vertex to the next.
    let level = levels[0]!;
    let nearest = Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      const distance = (ring[i]! - x) ** 2 + (ring[i + 1]! - z) ** 2;
      if (distance >= nearest) continue;
      nearest = distance;
      level = levels[i / 2]!;
    }
    return level;
  }
  return -Infinity;
}

function inside(ring: readonly number[], x: number, z: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [az, bz] = [ring[i + 1]!, ring[j + 1]!];
    if (az > z !== bz > z && x < ((ring[j]! - ring[i]!) * (z - az)) / (bz - az) + ring[i]!) odd = !odd;
  }
  return odd;
}
