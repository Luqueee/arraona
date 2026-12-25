import { DoubleSide, MeshDepthMaterial } from "three";
import type { DataTexture, IUniform } from "three";
import { float, positionLocal, smoothstep, texture, vec3 } from "three/tsl";
import type { MeshStandardNodeMaterial, Node } from "three/webgpu";

import { CELL } from "@arraona/shared";

import type { BuildingTextures } from "../textures";
import { facadeInputs, facadeMaterial } from "./facade";
import { createRail } from "./rail";
import { buildingShadow } from "./shadow";
import { solidMaterials } from "./solid";

function applyShadow(materials: MeshStandardNodeMaterial[], position: Node<"vec3">) {
  for (const material of materials) {
    material.castShadowPositionNode = position;
    material.shadowSide = DoubleSide;
  }
}

/** Materials for building attributes and texture arrays on the WebGPU renderer. */
export function createWebGPUBuildingMaterials(textures: BuildingTextures, night: IUniform<number>) {
  const inputs = facadeInputs(textures, night);
  const { nightNode, panel, misc } = inputs;
  const { facade, albedo, windows } = facadeMaterial(inputs);
  const { solid, detail } = solidMaterials(textures, inputs.scales, nightNode);
  const rail = createRail();
  const shadow = buildingShadow(inputs.sunNode);
  applyShadow([facade, solid, detail], shadow.position);
  const depth = new MeshDepthMaterial({ side: DoubleSide });
  const railDepth = new MeshDepthMaterial({ side: DoubleSide });
  return {
    facade,
    sun: inputs.sunNode.value,
    shadowMap: shadow.mapSize,
    facadeForCell(map: DataTexture) {
      const wall = facade.clone();
      wall.setupLightingModel = facade.setupLightingModel;
      wall.setupSpecular = facade.setupSpecular;
      const streetUv = positionLocal.xz.mul((1 - 2 / map.image.width) / CELL).add(0.5);
      const lightMap = texture(map, streetUv, float(0));
      lightMap.onObjectUpdate(({ object }) => object!.userData.streetLight);
      const light = lightMap.r;
      const falloff = smoothstep(1, 6, panel.y.sub(misc.x.mul(0.01).sub(300))).oneMinus();
      const bounce = light
        .pow(3)
        .mul(falloff)
        .mul(nightNode)
        .mul(1 / Math.PI);
      wall.emissiveNode = windows.add(albedo.mul(vec3(0.32, 0.17, 0.07)).mul(bounce));
      return wall;
    },
    solid,
    detail,
    rail,
    depth,
    railDepth,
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
