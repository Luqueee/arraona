import { type MeshStandardMaterial, NoColorSpace } from "three";

import { dressGpuBody } from "./gpu-material";

export interface FleetUniforms {
  /** 0 by day, 1 at night. */
  uNight: { value: number };
}

/** Paint the body, illuminate lamps and select number plates per instance. */
export function dressBody(source: MeshStandardMaterial, plate: number[] | undefined, uniforms: FleetUniforms) {
  if (plate && source.emissiveMap) source.emissiveMap.colorSpace = NoColorSpace;
  if (plate)
    for (const map of [source.map, source.normalMap, source.roughnessMap, source.emissiveMap])
      if (map) map.anisotropy = 8;
  return dressGpuBody(source, plate, uniforms) as unknown as MeshStandardMaterial;
}
