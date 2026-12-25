import type { GroundLayer as Layer } from "@arraona/engine";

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
  return createGroundNodeMaterial(
    layer,
    textures,
    photo,
    `${image}_c` as Parameters<typeof createGroundNodeMaterial>[3],
  );
}
