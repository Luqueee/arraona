import { CELL, HALF } from "../contracts";
import type { Deck, Ring, Surface, SurfaceMaterial } from "../contracts";

export interface SurfaceFeel {
  /** Peak friction coefficient. */
  grip: number;
  /** Share of the peak that a sliding tyre keeps. Loose ground barely loses any. */
  slide: number;
  /** Rolling resistance coefficient. */
  drag: number;
  /** How much it shakes the car, 0-1, and the distance between bumps in metres. */
  rumble: number;
  pitch: number;
  /** Throws dust instead of burning rubber. */
  loose: boolean;
}

const paved = (grip: number, drag: number, rumble: number, pitch: number): SurfaceFeel => ({
  grip,
  slide: 0.86,
  drag,
  rumble,
  pitch,
  loose: false,
});

const FEEL: Record<SurfaceMaterial, SurfaceFeel> = {
  asphalt: paved(1, 0.013, 0, 1),
  concrete: paved(0.95, 0.013, 0.08, 2.5),
  panot: paved(0.9, 0.015, 0.28, 0.2),
  stone: paved(0.85, 0.016, 0.35, 0.4),
  cobble: paved(0.78, 0.021, 1, 0.12),
  soil: { grip: 0.55, slide: 0.92, drag: 0.05, rumble: 0.6, pitch: 0.7, loose: true },
  grass: { grip: 0.55, slide: 0.88, drag: 0.075, rumble: 0.5, pitch: 0.9, loose: true },
};
const MATERIALS = Object.keys(FEEL) as SurfaceMaterial[];
const FEELS = MATERIALS.map((material) => FEEL[material]);

/** Side of a square of the raster, metres. */
const PIXEL = 0.5;
const SIDE = CELL / PIXEL;
// Keep the use of the paving separate from its material, without a second city-sized raster.
const WALKABLE = 0x80;

/**
 * Ground material of a cell on a half-metre raster. Ground that no surface covers counts as asphalt. Under a bridge
 * there is room for one answer only, and it is that of the bridge.
 */
export function rasterSurfaces(surfaces: readonly Surface[], decks: readonly Deck[] = []): Uint8Array {
  const raster = new Uint8Array(SIDE * SIDE);
  for (const { kind, material, ring, holes } of surfaces) {
    const value = MATERIALS.indexOf(material) | (kind === "sidewalk" || kind === "pedestrian" ? WALKABLE : 0);
    if (value > 0) fill(raster, ring, holes, value);
  }
  for (const { path, width, walks } of decks) {
    const half = width / 2 + Math.max(...walks);
    for (let i = 0; i + 5 < path.length; i += 3) {
      const x0 = path[i]!;
      const z0 = path[i + 2]!;
      const x1 = path[i + 3]!;
      const z1 = path[i + 5]!;
      const length = Math.hypot(x1 - x0, z1 - z0) || 1;
      const sx = (-(z1 - z0) / length) * half;
      const sz = ((x1 - x0) / length) * half;
      fill(raster, [x0 + sx, z0 + sz, x1 + sx, z1 + sz, x1 - sx, z1 - sz, x0 - sx, z0 - sz], [], 0);
    }
  }
  return raster;
}

function fill(raster: Uint8Array, ring: Ring, holes: readonly Ring[], value: number) {
  const crossings: number[] = [];
  let north = Infinity;
  let south = -Infinity;
  for (let i = 1; i < ring.length; i += 2) {
    north = Math.min(north, ring[i]!);
    south = Math.max(south, ring[i]!);
  }
  const first = Math.max(0, Math.ceil((north + HALF) / PIXEL - 0.5));
  const last = Math.min(SIDE - 1, Math.floor((south + HALF) / PIXEL - 0.5));
  for (let row = first; row <= last; row++) {
    const z = (row + 0.5) * PIXEL - HALF;
    crossings.length = 0;
    cross(ring, z, crossings);
    for (const hole of holes) cross(hole, z, crossings);
    // A single span is the common case for streets and bridge segments.
    if (crossings.length === 2) {
      const left = crossings[0]!;
      if (left > crossings[1]!) {
        crossings[0] = crossings[1]!;
        crossings[1] = left;
      }
    } else if (crossings.length > 2) crossings.sort(ascending);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = Math.max(0, Math.ceil((crossings[i]! + HALF) / PIXEL - 0.5));
      const to = Math.min(SIDE, Math.floor((crossings[i + 1]! + HALF) / PIXEL - 0.5) + 1);
      if (to > from) raster.fill(value, row * SIDE + from, row * SIDE + to);
    }
  }
}

const keyOf = (i: number, j: number) => i * 4096 + j;

/** What the ground is made of, over all loaded cells and in map coordinates. */
export class SurfaceMap {
  private readonly rasters = new Map<number, Uint8Array>();
  /** The cell asked for last: hardly any question is about another. */
  private lastKey = NaN;
  private last: Uint8Array | undefined;

  /** @param x middle of the cell, like `z`. */
  set(x: number, z: number, raster: Uint8Array | null) {
    const key = keyOf(Math.round(x / CELL), Math.round(z / CELL));
    if (raster) this.rasters.set(key, raster);
    else this.rasters.delete(key);
    this.lastKey = NaN;
  }

  at(x: number, z: number): SurfaceFeel {
    return FEELS[this.sample(x, z) & ~WALKABLE]!;
  }

  walkable(x: number, z: number): boolean {
    return (this.sample(x, z) & WALKABLE) !== 0;
  }

  private sample(x: number, z: number): number {
    const i = Math.floor((x + HALF) / CELL);
    const j = Math.floor((z + HALF) / CELL);
    const key = keyOf(i, j);
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.last = this.rasters.get(key);
    }
    if (!this.last) return 0;
    const column = Math.floor((x + HALF - i * CELL) / PIXEL);
    const row = Math.floor((z + HALF - j * CELL) / PIXEL);
    return this.last[row * SIDE + column]!;
  }
}

const ascending = (a: number, b: number) => a - b;

function cross(ring: Ring, z: number, out: number[]) {
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!;
    const zj = ring[j + 1]!;
    if (zi > z !== zj > z) out.push(ring[i]! + ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi));
  }
}
