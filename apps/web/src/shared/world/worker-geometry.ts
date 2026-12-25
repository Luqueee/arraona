import {
  groupGeometry,
  loadGeometryWasm,
  recoverGeometry,
  type GeometryProcessor,
  type GeometryVariant,
} from "@arraona/engine";

let geometry: Promise<GeometryProcessor> | undefined;
let geometryVariant: GeometryVariant | "ts" | undefined;

/** Loads once per variant and retains the TypeScript fallback when WASM is unavailable. */
export function geometryProcessor(variant: GeometryVariant | "ts"): Promise<GeometryProcessor> {
  if (!geometry || geometryVariant !== variant) {
    geometryVariant = variant;
    geometry =
      variant === "ts"
        ? Promise.resolve(groupGeometry)
        : loadGeometryWasm(variant).then(recoverGeometry, () => groupGeometry);
  }
  return geometry;
}
