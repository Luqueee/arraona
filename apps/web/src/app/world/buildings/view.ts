import { type IUniform, MathUtils, type WebGLRenderer } from "three";
import { QUALITY, shadowReach } from "../../engine/env/quality";
import type { Quality } from "@arraona/shared";
import { type ChunkOptions, chunkSettings } from "../chunk-mesh";
import { DETAIL_FADE, createMaterials } from "./materials";
import { loadBuildingTextures } from "./textures";
import type { Sink } from "@arraona/engine";

/** Ironwork and small parts only cast shadows this close, in metres. */
const SMALL_SHADOWS = 35;

export interface BuildingsView {
  /** How each set of buffers is drawn. */
  options: Record<keyof Sink, ChunkOptions>;
  /** 0 by day, 1 with every lamp on. */
  night: IUniform<number>;
  update(timeOfDay: number, quality: Quality): void;
  dispose(): void;
}

export async function loadBuildingsView(gl: WebGLRenderer, signal: AbortSignal): Promise<BuildingsView> {
  const materials = createMaterials(await loadBuildingTextures(gl, signal));
  const { facade, solid, detail, rail, depth, railDepth } = materials;
  const small = { drawn: DETAIL_FADE[1], casts: SMALL_SHADOWS };
  return {
    options: {
      facade: { material: facade, depth },
      solid: { material: solid, depth },
      detail: { ...small, material: detail, depth, order: 1 },
      rail: { ...small, material: rail, depth: railDepth, order: 2 },
    },
    night: materials.night,
    update(timeOfDay, quality) {
      chunkSettings.shadowDistance = shadowReach(quality);
      materials.shadowMap.value = QUALITY[quality].shadowMap;
      materials.night.value = Math.max(
        1 - MathUtils.smoothstep(timeOfDay, 6.2, 7.2),
        MathUtils.smoothstep(timeOfDay, 19.4, 20.4),
      );
    },
    dispose: materials.dispose,
  };
}
