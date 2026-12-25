import { MeshStandardMaterial } from "three";

import type { GroundLayer as Layer } from "@arraona/engine";
import { runtime } from "@arraona/shared";

import { patch } from "./shader";
import { createGroundNodeMaterial } from "./surface-nodes";
import type { Photo, TextureSet } from "./textures";

/** Selects the texture family used by a ground layer. */
function textureFamily(layer: Layer) {
  return layer === "marking"
    ? "asphalt"
    : layer === "cover"
      ? "covers"
      : layer === "apron"
        ? "soil"
        : layer === "parkPlaza" || layer === "parkWall" || layer === "parkBlue"
          ? "stone"
          : layer;
}

/** Creates the material for a ground layer. */
export function createMaterial(layer: Layer, textures: TextureSet, photo: Photo) {
  const image = textureFamily(layer);
  if (runtime.webgpu) {
    return createGroundNodeMaterial(
      layer,
      textures,
      photo,
      `${image}_c` as Parameters<typeof createGroundNodeMaterial>[3],
    );
  }
  const decal = layer === "marking" || layer === "cover";
  const material = new MeshStandardMaterial({
    map: textures[`${image}_c`],
    normalMap: textures[`${image}_n`],
    metalness: layer === "cover" ? 0.35 : 0,
    roughness: 1,
    transparent: decal,
    depthWrite: !decal,
    polygonOffset: decal || layer === "kerb",
    polygonOffsetFactor: -1,
    polygonOffsetUnits: decal ? -4 : -2,
  });
  material.onBeforeCompile = patch(layer, textures, photo);
  material.customProgramCacheKey = () => `ground-${layer}`;
  return material;
}
