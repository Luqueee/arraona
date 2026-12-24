import { HALF, type Terrain, sampleTerrain } from "../../contracts";
import type { Joined } from "./mesh";

/** Distances from the edge of the square where the apron has vertices, metres. The file has the ground up to 64. */
const RINGS = [0, 10, 24, 44, 62];
/** The outermost ring dives under the far view, so that the two meet without a gap wherever that may be. */
const DIP = 1.5;
/** Metres between vertices along a side, and along the edge itself, where the ground mesh has one every metre too. */
const STEP = 10;
const SIDE = 2 * HALF;
const COLUMNS = SIDE / STEP + 1;
/** Edge of the ground mesh, half a centimetre past the square. */
const EDGE = HALF + 0.005;

/** Real ground around the square on the sides where the map ends, which carries over to the far view. */
export interface Apron {
  /** x, y, z triples. */
  positions: Float32Array;
  indices: Uint32Array;
  /** Triangles that hang down from the other sides: from the air the cell can be seen next to the far view. */
  skirt: Uint32Array;
}

/** How far they hang down, metres. */
const SKIRT = 6;

export function buildApron(terrain: Terrain, joined: Joined): Apron {
  const positions: number[] = [];
  const indices: number[] = [];
  const skirt: number[] = [];
  const point = (x: number, z: number, dip: boolean) => {
    positions.push(x, sampleTerrain(terrain, x, z) - (dip ? DIP : 0), z);
    return positions.length / 3 - 1;
  };
  /** Faces up, whichever way round the corners come. */
  const triangle = (a: number, b: number, c: number) => {
    const turn =
      (positions[b * 3 + 2]! - positions[a * 3 + 2]!) * (positions[c * 3]! - positions[a * 3]!) -
      (positions[b * 3]! - positions[a * 3]!) * (positions[c * 3 + 2]! - positions[a * 3 + 2]!);
    if (turn > 0) indices.push(a, b, c);
    else indices.push(a, c, b);
  };
  const grid = (rows: number[][]) => {
    for (let r = 0; r + 1 < rows.length; r++) {
      for (let k = 0; k + 1 < rows[r]!.length; k++) {
        triangle(rows[r]![k]!, rows[r]![k + 1]!, rows[r + 1]![k]!);
        triangle(rows[r + 1]![k]!, rows[r]![k + 1]!, rows[r + 1]![k + 1]!);
      }
    }
  };
  const last = RINGS.length - 1;
  const out = (ring: number) => (ring === 0 ? EDGE : HALF + RINGS[ring]!);

  for (const [side, away] of [
    ["west", -1],
    ["east", 1],
    ["north", -1],
    ["south", 1],
  ] as const) {
    if (joined[side]) {
      let before = -1;
      for (let s = 0; s <= SIDE; s += STEP / 2) {
        // Seen from outside this goes from left to right.
        const along = (side === "west" || side === "south" ? s : SIDE - s) - HALF;
        const upright = side === "west" || side === "east";
        const top = point(upright ? away * EDGE : along, upright ? along : away * EDGE, false);
        positions.push(positions[top * 3]!, positions[top * 3 + 1]! - SKIRT, positions[top * 3 + 2]!);
        if (before >= 0) skirt.push(before, before + 1, top + 1, before, top + 1, top);
        before = top;
      }
      continue;
    }
    const place = (along: number, ring: number) =>
      side === "west" || side === "east"
        ? point(away * out(ring), along - HALF, ring === last)
        : point(along - HALF, away * out(ring), ring === last);
    const edge = Array.from({ length: SIDE + 1 }, (_, s) => place(s, 0));
    const rows = RINGS.slice(1).map((_, r) => Array.from({ length: COLUMNS }, (_, k) => place(k * STEP, r + 1)));
    for (let k = 0; k + 1 < COLUMNS; k++) {
      const near = rows[0]![k]!;
      const next = rows[0]![k + 1]!;
      for (let i = 0; i < STEP; i++) triangle(edge[k * STEP + i]!, edge[k * STEP + i + 1]!, i < STEP / 2 ? near : next);
      triangle(edge[k * STEP + STEP / 2]!, near, next);
    }
    grid(rows);
  }
  for (const [ns, dz] of [
    ["north", -1],
    ["south", 1],
  ] as const) {
    for (const [ew, dx] of [
      ["west", -1],
      ["east", 1],
    ] as const) {
      if (joined[ns] || joined[ew]) continue;
      grid(RINGS.map((_, r) => RINGS.map((_, k) => point(dx * out(k), dz * out(r), r === last || k === last))));
    }
  }
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    skirt: Uint32Array.from(skirt),
  };
}

/** How far from the square the apron answers for the height of the ground, metres. Beyond, the far view does. */
export const APRON = 44;
const RIM_STEP = 2;
const RIM_N = (SIDE + 2 * APRON) / RIM_STEP + 1;

/** Ground around the square, every other metre, for `rimHeight`. */
export function rimOf(terrain: Terrain): Float32Array {
  const rim = new Float32Array(RIM_N * RIM_N);
  for (let row = 0; row < RIM_N; row++) {
    for (let column = 0; column < RIM_N; column++) {
      rim[row * RIM_N + column] = sampleTerrain(
        terrain,
        column * RIM_STEP - HALF - APRON,
        row * RIM_STEP - HALF - APRON,
      );
    }
  }
  return rim;
}

export function rimHeight(rim: Float32Array, x: number, z: number): number {
  const u = Math.min(RIM_N - 1.001, Math.max(0, (x + HALF + APRON) / RIM_STEP));
  const v = Math.min(RIM_N - 1.001, Math.max(0, (z + HALF + APRON) / RIM_STEP));
  const i = Math.floor(v) * RIM_N + Math.floor(u);
  const fu = u % 1;
  const fv = v % 1;
  return (
    (rim[i]! * (1 - fu) + rim[i + 1]! * fu) * (1 - fv) + (rim[i + RIM_N]! * (1 - fu) + rim[i + RIM_N + 1]! * fu) * fv
  );
}
