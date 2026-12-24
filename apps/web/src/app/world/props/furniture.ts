import type { PropType } from "@arraona/shared";

/** near: metres with full detail; far: metres until it dissolves; shadow: metres with a shadow. */
type FurnitureModel = Exclude<PropType, "manhole" | "sign_wall"> | "terrace_open";
const TERRACE_REACH = { near: 22, far: 240, shadow: 100 };
export const FURNITURE: Record<FurnitureModel, { near: number; far: number; shadow: number }> = {
  lamp_wall: { near: 20, far: 240, shadow: 45 },
  lamp_post: { near: 24, far: 320, shadow: 90 },
  bench: { near: 18, far: 130, shadow: 55 },
  bin: { near: 16, far: 100, shadow: 40 },
  bollard: { near: 14, far: 100, shadow: 40 },
  container: { near: 22, far: 220, shadow: 90 },
  signal: { near: 24, far: 260, shadow: 70 },
  sign: { near: 22, far: 220, shadow: 60 },
  bus_shelter: { near: 28, far: 300, shadow: 110 },
  bus_pole: { near: 24, far: 190, shadow: 65 },
  planter: { near: 18, far: 150, shadow: 60 },
  fountain: { near: 18, far: 110, shadow: 40 },
  hydrant: { near: 16, far: 90, shadow: 30 },
  terrace_set: TERRACE_REACH,
  terrace_open: TERRACE_REACH,
};
