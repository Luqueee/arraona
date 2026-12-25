import { max, normalMap, vec3, vec4 } from "three/tsl";
import { MeshStandardNodeMaterial } from "three/webgpu";

import type { GroundLayer as Layer } from "@arraona/engine";

import { ApronMaterial } from "./apron-material";
import { baseNodes } from "./node-base";
import { applyDecals } from "./node-decals";
import { applyPark } from "./node-park";
import { applyPaving } from "./node-paving";
import { applyTerrain } from "./node-terrain";
import type { Photo, TextureSet } from "./textures";
export function createGroundNodeMaterial(
  layer: Layer,
  textures: TextureSet,
  photo: Photo,
  family: keyof Pick<
    TextureSet,
    "asphalt_c" | "panot_c" | "stone_c" | "cobble_c" | "concrete_c" | "soil_c" | "grass_c" | "kerb_c" | "covers_c"
  >,
) {
  const initial = baseNodes(layer, textures, photo, family);
  const nodes = applyPark(applyDecals(applyTerrain(applyPaving(initial))));
  const { color, alpha, roughness, slope } = nodes;
  const z = max(slope.dot(slope).oneMinus(), 0.05).sqrt();
  const decal = layer === "marking" || layer === "cover";
  const material = layer === "apron" ? new ApronMaterial(photo) : new MeshStandardNodeMaterial();
  material.setValues({
    metalness: layer === "cover" ? 0.35 : 0,
    roughness: 1,
    transparent: decal,
    depthWrite: !decal,
    polygonOffset: decal || layer === "kerb",
    polygonOffsetFactor: -1,
    polygonOffsetUnits: decal ? -4 : -2,
  });
  material.colorNode = vec4(color, alpha);
  material.roughnessNode = roughness;
  material.normalNode = normalMap(vec3(slope.mul(0.5).add(0.5), z.mul(0.5).add(0.5)));
  return material;
}
