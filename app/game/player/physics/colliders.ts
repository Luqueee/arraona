import type RapierModule from "@dimforge/rapier3d-compat";

export type Rapier = typeof RapierModule;

/**
 * Height of what one stands on. `y` is that of whoever asks: a bridge above it does not count. Without it, the ground
 * below any bridge.
 */
export type GroundHeight = (x: number, z: number, y?: number) => number;

const LAYER = { solid: 1, slim: 2, car: 4, person: 8, parked: 16, boundary: 32, traffic: 64, debris: 128 } as const;
/** Everything that stays put. */
const FIXED = LAYER.solid | LAYER.slim | LAYER.parked | LAYER.boundary;
const groups = (member: number, collidesWith: number) => ((member << 16) | collidesWith) >>> 0;

/** Rapier interaction groups: membership in the high half, filter in the low half. */
export const GROUPS = {
  /** Ground, buildings and anything big enough to stop the camera. */
  solid: groups(LAYER.solid, 0xffff),
  /** Poles, trunks and street furniture: they stop bodies but the camera looks past them. */
  slim: groups(LAYER.slim, 0xffff),
  parked: groups(LAYER.parked, 0xffff),
  boundary: groups(LAYER.boundary, 0xffff),
  // The car never meets the person in the solver: Walker resolves that pair itself.
  car: groups(LAYER.car, FIXED | LAYER.traffic | LAYER.debris),
  person: groups(LAYER.person, FIXED | LAYER.traffic | LAYER.debris),
  traffic: groups(LAYER.traffic, FIXED | LAYER.traffic | LAYER.car | LAYER.person | LAYER.debris),
  trafficGhost: groups(LAYER.traffic, FIXED | LAYER.traffic | LAYER.person | LAYER.debris),
  /** Pieces of broken street furniture. Neither the wheels nor the camera notice them. */
  debris: groups(LAYER.debris, FIXED | LAYER.car | LAYER.person | LAYER.traffic | LAYER.debris),
  wheels: groups(LAYER.car, LAYER.solid),
  camera: groups(LAYER.person, LAYER.solid | LAYER.parked),
  /** The camera drone also meets trunks and poles. */
  drone: groups(LAYER.person, FIXED),
  /** Whatever a car cannot be set down on. */
  footprint: groups(LAYER.car, FIXED),
} as const;

export const headingQuaternion = (heading: number) => ({
  x: 0,
  y: Math.sin(heading / 2),
  z: 0,
  w: Math.cos(heading / 2),
});
