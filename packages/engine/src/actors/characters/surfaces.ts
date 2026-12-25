import {
  DoubleSide,
  type Material,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  type Texture,
  TextureLoader,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { gpuCardNormals, gpuCloth, gpuPhysical } from "./gpu-surfaces";

const TEXTURES = "/textures/character/";

/** Threads per tile in weave.webp and twill.webp, and how much cloth one UV unit covers (tools/character). */
const JACKET_TILES = 78;
const DENIM_TILES = 92;

export interface Surface {
  material: Material;
  shadow: boolean;
  /** Belongs to the head: hidden when the camera sits inside it. */
  head: boolean;
}

interface Shared {
  users: number;
  byMesh: Map<string, Surface>;
  textures: Texture[];
}

const shared = new WeakMap<GLTF, Shared>();

export const modelInUse = (gltf: GLTF) => shared.has(gltf);

/** Materials are built once per loaded model and freed with their last user. */
export function acquireSurfaces(gltf: GLTF) {
  let current = shared.get(gltf);
  if (!current) {
    current = build(gltf);
    shared.set(gltf, current);
  }
  const entry = current;
  entry.users++;
  let released = false;
  return {
    textures: entry.textures,
    of: (mesh: string): Surface => {
      const surface = entry.byMesh.get(mesh);
      if (!surface) throw new Error(`person: unknown mesh "${mesh}"`);
      return surface;
    },
    release: () => {
      if (released) return;
      released = true;
      if (--entry.users > 0) return;
      for (const { material } of entry.byMesh.values()) material.dispose();
      for (const texture of entry.textures) texture.dispose();
      gltf.scene.traverse((node) => {
        if (node instanceof Mesh) node.geometry.dispose();
      });
      if (shared.get(gltf) === entry) shared.delete(gltf);
    },
  };
}

function build(gltf: GLTF): Shared {
  const textures: Texture[] = [];
  const loader = new TextureLoader();
  const load = (file: string, tiled: boolean) => {
    const texture = loader.load(TEXTURES + file);
    if (tiled) texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = 8;
    // The maps share their orientation with the glTF textures.
    texture.flipY = tiled;
    textures.push(texture);
    return texture;
  };

  const source = new Map<string, MeshStandardMaterial>();
  gltf.scene.traverse((node) => {
    if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return;
    source.set(node.name, node.material);
    for (const map of [node.material.map, node.material.normalMap, node.material.roughnessMap]) {
      if (!map) continue;
      map.anisotropy = 8;
      if (!textures.includes(map)) textures.push(map);
    }
  });

  const make = surfaceFactories(load);
  const materials = new Map<Material, Material>();
  const byMesh = new Map<string, Surface>();
  for (const [mesh, from] of source) {
    const factory = make[from.name];
    if (!factory) throw new Error(`person: unknown material "${from.name}"`);
    let material = materials.get(from);
    if (!material) {
      // The loaded model outlives these materials and may be dressed again, so it stays as it came.
      material = factory(from.clone());
      materials.set(from, material);
    }
    byMesh.set(mesh, { material, shadow: !SHADOWLESS.has(from.name), head: HEAD_MESHES.has(mesh) });
  }
  return { users: 0, byMesh, textures };
}

function skin(from: MeshStandardMaterial) {
  const material = gpuPhysical(from, true);
  material.specularIntensity = 0.8;
  // Casting only with back faces lets low sun through between the lips.
  material.shadowSide = DoubleSide;
  return material;
}

function overlay(from: MeshStandardMaterial) {
  from.transparent = true;
  from.depthWrite = false;
  from.roughness = 0.6;
  return from;
}

function surfaceFactories(load: (file: string, tiled: boolean) => Texture) {
  const plain = (from: MeshStandardMaterial) => from;
  const make: Record<string, (from: MeshStandardMaterial) => Material> = {
    skin,
    hands: skin,
    eye: (from) => {
      const material = gpuPhysical(from);
      // Lids and lashes keep most of the sky off a real eye.
      material.clearcoat = 0.45;
      material.clearcoatRoughness = 0.02;
      material.roughness = 0.5;
      return material;
    },
    hair: (from) => {
      const material = gpuPhysical(from);
      material.alphaTest = 0.42;
      material.alphaToCoverage = true;
      material.anisotropy = 0.5;
      material.anisotropyMap = load("hair_direction.webp", false);
      material.specularIntensity = 0.55;
      material.specularColor.setRGB(1, 0.86, 0.72);
      gpuCardNormals(material);
      return material;
    },
    // Hair of everybody else: no map of strand directions, the relief carries the strands.
    strands: (from) => {
      const material = gpuPhysical(from);
      material.alphaTest = 0.42;
      material.alphaToCoverage = true;
      material.specularIntensity = 0.5;
      gpuCardNormals(material);
      return material;
    },
    beard: overlay,
    fringe: overlay,
    jacket: (from) => gpuCloth(from, load("weave.webp", true), JACKET_TILES, 0.55),
    jeans: (from) => gpuCloth(from, load("twill.webp", true), DENIM_TILES, 0.8),
    shoes: plain,
    outfit: plain,
    top: plain,
    trousers: plain,
    scarf: plain,
  };

  return make;
}

const HEAD_MESHES = new Set(["skin", "eyes", "hair", "beard", "scarf", "fringe"]);
const SHADOWLESS = new Set(["fringe", "beard", "eye"]);
