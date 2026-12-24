import { type Quality, runtime } from "@arraona/shared";

export interface QualityPreset {
  maxDpr: number;
  msaa: number;
  ao: "off" | "half" | "full";
  /** Texels per cascade side. */
  shadowMap: number;
  shadowDistance: number;
}

/** Metres that shadows reach further for each metre the drone is up: from there the ground begins far away. */
const PER_HEIGHT = 1.3;
export const shadowReach = (quality: Quality) =>
  QUALITY[quality].shadowDistance + (runtime.mode === "fly" ? PER_HEIGHT * Math.max(0, runtime.drone.height) : 0);

export const QUALITY: Record<Quality, QualityPreset> = {
  low: { maxDpr: 1, msaa: 0, ao: "off", shadowMap: 1024, shadowDistance: 140 },
  medium: { maxDpr: 1.25, msaa: 0, ao: "half", shadowMap: 2048, shadowDistance: 220 },
  high: { maxDpr: 1.5, msaa: 4, ao: "half", shadowMap: 4096, shadowDistance: 320 },
  ultra: { maxDpr: 2, msaa: 4, ao: "full", shadowMap: 4096, shadowDistance: 480 },
};
