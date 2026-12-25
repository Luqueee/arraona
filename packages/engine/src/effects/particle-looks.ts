import type { Bit } from "@arraona/simulation";

export interface Look {
  /** Half sizes in metres of an average one. */
  size: readonly [x: number, y: number, z: number];
  /** Linear colours to choose from. */
  colours: readonly (readonly [number, number, number])[];
  roughness: number;
  /** Random speed in every direction, m/s, and where around the place they start, metres. */
  burst: number;
  spread: number;
  /** Sails down at this speed instead of falling, m/s. */
  sails?: number;
}

/** How each kind of bit looks and flies. */
export const LOOKS: Record<Bit, Look> = {
  glass: {
    size: [0.019, 0.006, 0.015],
    colours: [
      [0.62, 0.8, 0.76],
      [0.85, 0.95, 0.93],
      [0.42, 0.62, 0.57],
    ],
    roughness: 0.22,
    burst: 1.7,
    spread: 0.3,
  },
  splinter: {
    size: [0.012, 0.009, 0.1],
    colours: [
      [0.42, 0.26, 0.13],
      [0.55, 0.38, 0.21],
      [0.25, 0.14, 0.07],
    ],
    roughness: 0.85,
    burst: 2.2,
    spread: 0.2,
  },
  leaf: {
    size: [0.045, 0.003, 0.055],
    colours: [
      [0.07, 0.13, 0.025],
      [0.12, 0.17, 0.03],
      [0.2, 0.17, 0.04],
    ],
    roughness: 0.7,
    burst: 1.1,
    spread: 1.3,
    sails: 1.1,
  },
  bark: {
    size: [0.03, 0.008, 0.055],
    colours: [
      [0.16, 0.12, 0.08],
      [0.27, 0.23, 0.16],
      [0.09, 0.06, 0.04],
    ],
    roughness: 0.95,
    burst: 1.5,
    spread: 0.15,
  },
  soil: {
    size: [0.036, 0.024, 0.032],
    colours: [
      [0.045, 0.028, 0.017],
      [0.07, 0.045, 0.027],
      [0.03, 0.02, 0.013],
    ],
    roughness: 1,
    burst: 1.7,
    spread: 0.3,
  },
  stone: {
    size: [0.031, 0.02, 0.026],
    colours: [
      [0.38, 0.36, 0.33],
      [0.26, 0.25, 0.23],
      [0.46, 0.44, 0.4],
    ],
    roughness: 0.95,
    burst: 1.9,
    spread: 0.15,
  },
  litter: {
    size: [0.055, 0.007, 0.042],
    colours: [
      [0.72, 0.7, 0.66],
      [0.5, 0.06, 0.05],
      [0.05, 0.16, 0.4],
      [0.35, 0.24, 0.12],
      [0.8, 0.62, 0.1],
    ],
    roughness: 0.7,
    burst: 2,
    spread: 0.2,
  },
  metal: {
    size: [0.024, 0.01, 0.036],
    colours: [
      [0.2, 0.2, 0.21],
      [0.42, 0.42, 0.43],
      [0.07, 0.08, 0.08],
    ],
    roughness: 0.35,
    burst: 2.4,
    spread: 0.1,
  },
  water: {
    size: [0.02, 0.055, 0.02],
    colours: [
      [0.7, 0.77, 0.8],
      [0.88, 0.92, 0.94],
    ],
    roughness: 0.15,
    burst: 0.75,
    spread: 0.06,
  },
};
