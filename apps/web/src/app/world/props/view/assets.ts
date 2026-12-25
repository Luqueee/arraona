import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import * as World from "~/shared/world";

import { plateSheet } from "../../../signs/plate-art";
import type { PropUniforms } from "../materials";
import { createWebGPUGlassMaterial } from "../materials/glass-webgpu";
import { createWebGPUPlateMaterials } from "../materials/plates-webgpu";
import { createWebGPUPropMaterials } from "../materials/webgpu";
import { FURNITURE_LAYERS, TREE_LAYERS, loadSurfaces } from "../textures";

/** Downloads the prop models and the textures they are drawn with. */
export async function loadPropAssets() {
  const loader = new GLTFLoader();
  const [trees, furniture, broken, treeSurfaces, cardSurfaces, itemSurfaces, sheet] = await Promise.all([
    loader.loadAsync(World.TREES_URL),
    loader.loadAsync(World.FURNITURE_URL),
    loader.loadAsync(World.PIECES_URL),
    loadSurfaces("trees", TREE_LAYERS),
    loadSurfaces("billboards", 1),
    loadSurfaces("furniture", FURNITURE_LAYERS),
    plateSheet(),
  ]);
  return { trees, furniture, broken, treeSurfaces, cardSurfaces, itemSurfaces, sheet };
}

export type PropAssets = Awaited<ReturnType<typeof loadPropAssets>>;

export async function createPropMaterials(assets: PropAssets, uniforms: PropUniforms) {
  const { treeSurfaces, cardSurfaces, itemSurfaces, sheet } = assets;
  const materials = createWebGPUPropMaterials(treeSurfaces, cardSurfaces, itemSurfaces, uniforms);
  const treeMaterials = materials.tree;
  const cardMaterials = materials.cards;
  const itemMaterials = materials.furniture;
  const plateMaterials = createWebGPUPlateMaterials(sheet, uniforms);
  const glass = createWebGPUGlassMaterial();
  return { treeMaterials, cardMaterials, itemMaterials, plateMaterials, glass };
}

export type PropMaterials = Awaited<ReturnType<typeof createPropMaterials>>;

/** Releases the textures and materials created for the props. */
export function disposePropResources(assets: PropAssets, materials: PropMaterials) {
  const { treeMaterials, cardMaterials, itemMaterials, plateMaterials, glass } = materials;
  assets.sheet.texture.dispose();
  for (const { lit, depth } of [treeMaterials, cardMaterials, itemMaterials, plateMaterials]) {
    lit.dispose();
    depth.dispose();
  }
  glass.dispose();
  for (const set of [assets.treeSurfaces, assets.cardSurfaces, assets.itemSurfaces]) {
    set.color.dispose();
    set.normal.dispose();
  }
}
