import { MathUtils, Vector3 } from "three";
import type { DataTexture, IUniform, WebGLRenderer } from "three";
import type { Quality } from "@arraona/shared";
import { sunDirection, type Sink } from "@arraona/engine";
import { QUALITY, shadowReach } from "../../engine/env/quality";
import { nightFromSunY, urbanNight } from "../../engine/env/night";
import { type ChunkOptions, chunkSettings } from "../chunk-mesh";
import { createWebGPUBuildingMaterials } from "./materials/webgpu";
import { loadBuildingTextures } from "./textures";

const SMALL_SHADOWS = 35;
const DETAIL_DISTANCE = 110;
const MOON = new Vector3(0.45, 0.72, 0.53).normalize();
const solarDirection = new Vector3();

export interface BuildingsView {
  options: Record<keyof Sink, ChunkOptions>;
  facadeForCell(map: DataTexture): ChunkOptions;
  night: IUniform<number>;
  update(timeOfDay: number, quality: Quality): void;
  dispose(): void;
}

export async function loadBuildingsView(gl: WebGLRenderer, signal: AbortSignal): Promise<BuildingsView> {
  const textures = await loadBuildingTextures(gl, signal);
  const night: IUniform<number> = { value: 0 };
  const materials = createWebGPUBuildingMaterials(textures, night);
  const { facade, solid, detail, rail, depth, railDepth } = materials;
  const small = { drawn: DETAIL_DISTANCE, casts: SMALL_SHADOWS };
  return {
    options: {
      facade: { material: facade, depth },
      solid: { material: solid, depth },
      detail: { ...small, material: detail, depth, order: 1 },
      rail: { ...small, material: rail, depth: railDepth, order: 2 },
    },
    facadeForCell: (map) => ({ material: materials.facadeForCell(map), depth }),
    night,
    update(timeOfDay, quality) {
      chunkSettings.shadowDistance = shadowReach(quality);
      materials.shadowMap.value = QUALITY[quality].shadowMap;
      night.value = urbanNight(timeOfDay);
      sunDirection(timeOfDay, solarDirection);
      const daylight = MathUtils.smoothstep(solarDirection.y, -0.02, 0.07);
      const sunPower = 6.5 * daylight;
      const moonPower = 0.12 * nightFromSunY(solarDirection.y) * (1 - daylight) * (1 - 0.74 * night.value);
      materials.sun.copy(MOON).multiplyScalar(moonPower).addScaledVector(solarDirection, sunPower).normalize();
    },
    dispose: materials.dispose,
  };
}
