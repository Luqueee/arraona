import type { Kn5Mesh } from "./parse";
import type { Settings } from "./settings";

export type Point = [number, number, number];

export interface Finish {
  name: string;
  color: Point;
  roughness: number;
  metalness: number;
  textured: boolean;
}

/** Each transform goes from KN5 mesh space to its moving part's local frame. */
export interface Part {
  group: string;
  matrix: number[];
  mesh: Kn5Mesh;
  finish: Finish;
  /** Height above the pivot where a combined boot and stick becomes rigid. */
  flexHeight?: number;
}

export interface Vehicle {
  points: Record<string, Point>;
  tilt: number;
  parts: Part[];
  atlas?: ImageBitmap;
  dials?: Settings["dials"];
  popups?: Record<string, Point>;
}

export type Reply = Vehicle | { error: string };
