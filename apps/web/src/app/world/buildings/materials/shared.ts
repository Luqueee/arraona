import { AddEquation, CustomBlending, OneMinusSrcAlphaFactor, SrcAlphaFactor } from "three";
import type { IUniform } from "three";

import type { BuildingTextures } from "../textures";

export interface BuildingUniforms {
  uLayerColor: IUniform<BuildingTextures["color"]>;
  uLayerNormal: IUniform<BuildingTextures["normal"]>;
  uSigns: IUniform<BuildingTextures["signs"]>;
  uNight: IUniform<number>;
}

/** Creates the uniforms shared by the building surface shaders. */
export function createUniforms(textures: BuildingTextures, night: IUniform<number>): BuildingUniforms {
  return {
    uLayerColor: { value: textures.color },
    uLayerNormal: { value: textures.normal },
    uSigns: { value: textures.signs },
    uNight: night,
  };
}

/** Inserts shader code immediately after a Three.js shader chunk. */
export const after = (chunk: string, code: string) => `#include <${chunk}>\n${code}`;

export const blended = {
  blending: CustomBlending,
  blendEquation: AddEquation,
  blendSrc: SrcAlphaFactor,
  blendDst: OneMinusSrcAlphaFactor,
} as const;
