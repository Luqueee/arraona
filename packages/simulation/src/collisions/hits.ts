import type { CellId } from "@arraona/shared";
import type { ParkedCar } from "./spawn";

export type HitBody = "player" | "traffic" | "parked" | "prop" | "wall" | "ground";

export type HitMaterial =
  | "car"
  | "steel"
  | "iron"
  | "wood"
  | "concrete"
  | "plastic"
  | "glass"
  | "tree"
  | "masonry"
  | "soil";

/** One of the two that met. */
export interface HitSide {
  body: HitBody;
  /** traffic: its slot. prop: its number in the cell, trees first and then items. Otherwise -1. */
  index: number;
  /** Cell of a prop, otherwise null. */
  cell: CellId | null;
  /** The parked car itself, otherwise null. */
  parked: ParkedCar | null;
  material: HitMaterial;
  /** Half the width of what does the hitting, metres: 0.06 for a post, 0.9 for the front of a car, 2 for a wall. */
  radius: number;
}

/** One knock, in map coordinates. */
export interface Hit {
  x: number;
  y: number;
  z: number;
  /** Unit vector, the way `a` is pushed. `b` goes the other way. */
  nx: number;
  ny: number;
  nz: number;
  /** Speed at which they closed in along it just before they met, m/s. */
  speed: number;
  /** N s. */
  impulse: number;
  /** The player's car when it takes part, otherwise the faster of the two. */
  a: HitSide;
  b: HitSide;
}

const side = (): HitSide => ({ body: "wall", index: -1, cell: null, parked: null, material: "masonry", radius: 0 });

/** Slower knocks than this are not worth telling, m/s. */
export const LEAST_HIT = 0.8;

/** The one object that carries every knock. Fill in all of it, then call emitHit(hit). */
export const hit: Hit = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, speed: 0, impulse: 0, a: side(), b: side() };

export function setSide(
  to: HitSide,
  body: HitBody,
  material: HitMaterial,
  radius: number,
  index = -1,
  cell: CellId | null = null,
  parked: ParkedCar | null = null,
) {
  to.body = body;
  to.material = material;
  to.radius = radius;
  to.index = index;
  to.cell = cell;
  to.parked = parked;
}

const listeners = new Set<(hit: Hit) => void>();

/**
 * Tells of every knock, from inside the physics step: note it down and do the work once per frame. The object is the
 * same every time, so copy what you keep. @returns how to stop listening.
 */
export function onHit(listener: (hit: Hit) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitHit(knock: Hit) {
  for (const listener of listeners) listener(knock);
}
