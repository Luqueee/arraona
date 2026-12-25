import type { DataTexture, IUniform, MeshStandardMaterial, WebGLRenderer } from "three";
import { CELL, type Quality } from "@arraona/shared";
import { QUALITY, shadowReach } from "../../engine/env/quality";
import { urbanNight } from "../../engine/env/night";
import { type ChunkOptions, chunkSettings } from "../chunk-mesh";
import { DETAIL_FADE, createMaterials } from "./materials";
import type { createWebGPUBuildingMaterials as CreateWebGPUBuildingMaterials } from "./materials/webgpu";
import { loadBuildingTextures, type BuildingTextures } from "./textures";
import type { Sink } from "@arraona/engine";

/** Ironwork and small parts only cast shadows this close, in metres. */
const SMALL_SHADOWS = 35;

export interface BuildingsView {
  /** How each set of buffers is drawn. */
  options: Record<keyof Sink, ChunkOptions>;
  facadeForCell(map: DataTexture): ChunkOptions;
  /** 0 by day, 1 with every lamp on. */
  night: IUniform<number>;
  update(timeOfDay: number, quality: Quality): void;
  dispose(): void;
}

/** Warm-up and streamed walls share the program, but not the cell texture. */
function facadeLighting(
  material: MeshStandardMaterial,
  compile: MeshStandardMaterial["onBeforeCompile"],
  map?: DataTexture,
) {
  material.customProgramCacheKey = () => "city-facade";
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.streetLight = { value: map ?? null };
    shader.uniforms.streetScale = { value: map ? (1 - 2 / map.image.width) / CELL : 0 };
    shader.vertexShader = `uniform float streetScale;
varying vec2 vStreetUv;
${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
vStreetUv = position.xz * streetScale + 0.5;`,
    );
    shader.fragmentShader = `uniform sampler2D streetLight;
varying vec2 vStreetUv;
${shader.fragmentShader}`.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
float wallHeight = vPanelUv.y - vMisc.x;
if ( uNight > 0.0 && wallHeight < 6.0 ) {
  float lamp = textureLod( streetLight, vStreetUv, 0.0 ).r;
  float bounce = lamp * lamp * lamp * ( 1.0 - smoothstep( 1.0, 6.0, wallHeight ) );
  reflectedLight.indirectDiffuse += uNight * bounce * vec3( 0.32, 0.17, 0.07 ) * BRDF_Lambert( material.diffuseColor );
}`,
    );
  };
}

export async function loadBuildingsView(gl: WebGLRenderer, signal: AbortSignal): Promise<BuildingsView> {
  const textures = await loadBuildingTextures(gl, signal);
  if ((gl as WebGLRenderer & { isWebGPURenderer?: boolean }).isWebGPURenderer) {
    // Node materials are loaded only for the WebGPU backend.
    const { createWebGPUBuildingMaterials } = await import("./materials/webgpu");
    return createWebGPUBuildings(textures, createWebGPUBuildingMaterials);
  }
  return createWebGLBuildings(textures);
}

function createWebGPUBuildings(
  textures: BuildingTextures,
  createWebGPUBuildingMaterials: typeof CreateWebGPUBuildingMaterials,
): BuildingsView {
  const night: IUniform<number> = { value: 0 };
  const materials = createWebGPUBuildingMaterials(textures, night);
  const { facade, solid, detail, rail, depth, railDepth } = materials;
  const small = { drawn: DETAIL_FADE[1], casts: SMALL_SHADOWS };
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
      night.value = urbanNight(timeOfDay);
    },
    dispose: materials.dispose,
  };
}

function createWebGLBuildings(textures: BuildingTextures): BuildingsView {
  const materials = createMaterials(textures);
  const { facade, solid, detail, rail, depth, railDepth } = materials;
  const compile = facade.onBeforeCompile;
  facadeLighting(facade, compile);
  const small = { drawn: DETAIL_FADE[1], casts: SMALL_SHADOWS };
  return {
    options: {
      facade: { material: facade, depth },
      solid: { material: solid, depth },
      detail: { ...small, material: detail, depth, order: 1 },
      rail: { ...small, material: rail, depth: railDepth, order: 2 },
    },
    facadeForCell(map) {
      const material = facade.clone();
      facadeLighting(material, compile, map);
      return { material, depth };
    },
    night: materials.night,
    update(timeOfDay, quality) {
      chunkSettings.shadowDistance = shadowReach(quality);
      materials.shadowMap.value = QUALITY[quality].shadowMap;
      materials.night.value = urbanNight(timeOfDay);
    },
    dispose: materials.dispose,
  };
}
