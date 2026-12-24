import type { SurfaceMaterial } from "@arraona/shared";

export const LAYERS = [
  "asphalt",
  "panot",
  "stone",
  "cobble",
  "concrete",
  "soil",
  "grass",
  "kerb",
  "apron",
  "marking",
  "cover",
  "parkPlaza",
  "parkWall",
  "parkBlue",
] as const satisfies readonly (
  | SurfaceMaterial
  | "kerb"
  | "apron"
  | "marking"
  | "cover"
  | "parkPlaza"
  | "parkWall"
  | "parkBlue"
)[];
export type Layer = (typeof LAYERS)[number];
