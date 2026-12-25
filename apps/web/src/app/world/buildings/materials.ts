import { DoubleSide, type IUniform, type MeshDepthMaterial, type MeshStandardMaterial } from "three";

import { createDepth } from "./materials/depth";
import { createFacade } from "./materials/facade";
import { createRail } from "./materials/rail";
import { createUniforms } from "./materials/shared";
import { createSolid } from "./materials/solid";
import type { BuildingTextures } from "./textures";

export interface BuildingMaterials {
  facade: MeshStandardMaterial;
  solid: MeshStandardMaterial;
  /** `solid`, dissolving with distance. */
  detail: MeshStandardMaterial;
  rail: MeshStandardMaterial;
  /** Shadow pass of everything but the railings. */
  depth: MeshDepthMaterial;
  /** Texels per side of the shadow map, so faces step back by as much as its filter reaches. */
  shadowMap: IUniform<number>;
  railDepth: MeshDepthMaterial;
  /** 0 by day, 1 with every lamp on. */
  night: IUniform<number>;
  dispose(): void;
}

/** Small parts dissolve between these distances, in metres. */
export const DETAIL_FADE = [60, 110] as const;
const FADE = `smoothstep( ${DETAIL_FADE[1].toFixed(1)}, ${DETAIL_FADE[0].toFixed(1)}, length( vViewPosition ) )`;

/** Creates building materials and owns their texture resources. */
export function createMaterials(textures: BuildingTextures): BuildingMaterials {
  const night: IUniform<number> = { value: 0 };
  const uniforms = createUniforms(textures, night);
  const facade = createFacade(uniforms);
  const { solid, detail } = createSolid(uniforms, FADE);
  const rail = createRail(FADE);
  // Both wall faces cast shadows, including the near face at inner corners.
  for (const material of [facade, solid, detail]) material.shadowSide = DoubleSide;
  const { depth, railDepth, shadowMap } = createDepth();

  return {
    facade,
    solid,
    detail,
    rail,
    depth,
    shadowMap,
    railDepth,
    night,
    dispose() {
      facade.dispose();
      solid.dispose();
      detail.dispose();
      rail.dispose();
      depth.dispose();
      railDepth.dispose();
      textures.color.dispose();
      textures.normal.dispose();
      textures.signs.dispose();
    },
  };
}
