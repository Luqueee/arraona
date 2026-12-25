import {
  DoubleSide,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  ShaderChunk,
  type Texture,
  TextureLoader,
  type WebGLProgramParametersWithUniforms,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { MeshPhysicalNodeMaterial } from "three/webgpu";
import { runtime } from "@arraona/shared";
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

const shared = new WeakMap<GLTF, Map<boolean, Shared>>();

export const modelInUse = (gltf: GLTF) => shared.has(gltf);

/** Materials are built once per loaded model and freed with their last user. */
export function acquireSurfaces(gltf: GLTF) {
  let variants = shared.get(gltf);
  if (!variants) {
    variants = new Map();
    shared.set(gltf, variants);
  }
  const backend = runtime.webgpu;
  let entry = variants.get(backend);
  if (!entry) {
    entry = build(gltf);
    variants.set(backend, entry);
  }
  const current = entry;
  const currentVariants = variants;
  current.users++;
  let released = false;
  return {
    textures: current.textures,
    of: (mesh: string): Surface => {
      const surface = current.byMesh.get(mesh);
      if (!surface) throw new Error(`person: unknown mesh "${mesh}"`);
      return surface;
    },
    release: () => {
      if (released) return;
      released = true;
      if (--current.users > 0) return;
      for (const { material } of current.byMesh.values()) material.dispose();
      currentVariants.delete(backend);
      for (const texture of current.textures) {
        let inUse = false;
        for (const variant of currentVariants.values()) {
          if (variant.textures.includes(texture)) {
            inUse = true;
            break;
          }
        }
        if (!inUse) texture.dispose();
      }
      if (currentVariants.size === 0) {
        gltf.scene.traverse((node) => {
          if (node instanceof Mesh) node.geometry.dispose();
        });
        if (shared.get(gltf) === currentVariants) shared.delete(gltf);
      }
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

function physical(from: MeshStandardMaterial, skin = false) {
  return runtime.webgpu
    ? gpuPhysical(from, skin)
    : new MeshPhysicalMaterial({
        normalScale: from.normalScale.clone(),
        map: from.map,
        normalMap: from.normalMap,
        roughnessMap: from.roughnessMap,
        aoMap: from.aoMap,
        roughness: from.roughness,
        metalness: 0,
        side: from.side,
      });
}

function skin(from: MeshStandardMaterial) {
  const material = physical(from, true);
  material.specularIntensity = 0.8;
  if (!runtime.webgpu) material.onBeforeCompile = scatter;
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
      const material = physical(from);
      // Lids and lashes keep most of the sky off a real eye.
      material.clearcoat = 0.45;
      material.clearcoatRoughness = 0.02;
      material.roughness = 0.5;
      return material;
    },
    hair: (from) => {
      const material = physical(from);
      material.alphaTest = 0.42;
      material.alphaToCoverage = true;
      material.anisotropy = 0.5;
      material.anisotropyMap = load("hair_direction.webp", false);
      material.specularIntensity = 0.55;
      material.specularColor.setRGB(1, 0.86, 0.72);
      if (material instanceof MeshPhysicalNodeMaterial) gpuCardNormals(material);
      else material.onBeforeCompile = keepCardNormals;
      return material;
    },
    // Hair of everybody else: no map of strand directions, the relief carries the strands.
    strands: (from) => {
      const material = physical(from);
      material.alphaTest = 0.42;
      material.alphaToCoverage = true;
      material.specularIntensity = 0.5;
      if (material instanceof MeshPhysicalNodeMaterial) gpuCardNormals(material);
      else material.onBeforeCompile = keepCardNormals;
      return material;
    },
    beard: overlay,
    fringe: overlay,
    jacket: (from) => cloth(from, load("weave.webp", true), JACKET_TILES, 0.55),
    jeans: (from) => cloth(from, load("twill.webp", true), DENIM_TILES, 0.8),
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

/**
 * Hair cards stand for a volume: seen from behind they keep their normal instead of turning dark. Normals that would
 * face away are tilted towards the camera, where grazing highlights no longer blow up into sparks.
 */
function keepCardNormals(shader: WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <normal_fragment_begin>",
      ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"),
    )
    .replace(
      "#include <normal_fragment_maps>",
      `#include <normal_fragment_maps>
      vec3 toCamera = normalize( vViewPosition );
      normal = normalize( normal + toCamera * max( 0.0, 0.25 - dot( normal, toCamera ) ) );`,
    );
}

/** Light bleeds through skin past the terminator, red the furthest. */
function scatter(shader: WebGLProgramParametersWithUniforms) {
  const chunk = "#include <lights_physical_pars_fragment>";
  shader.fragmentShader = shader.fragmentShader
    .replace(chunk, `${chunk}\n${SCATTER}`)
    .replace(
      "#include <lights_fragment_begin>",
      `#undef RE_Direct\n#define RE_Direct RE_Direct_Skin\n#include <lights_fragment_begin>`,
    );
}

const SCATTER = /* glsl */ `
void RE_Direct_Skin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float d = dot( geometryNormal, directLight.direction );
  const vec3 wrapWidth = vec3( 0.34, 0.12, 0.07 );
  vec3 wrapped = saturate( ( vec3( d ) + wrapWidth ) / ( 1.0 + wrapWidth ) );
  vec3 extra = max( wrapped * wrapped - vec3( saturate( d ) ), 0.0 );
  reflectedLight.directDiffuse += extra * directLight.color * BRDF_Lambert( material.diffuseContribution );
}`;

/** Adds thread relief on top of the baked folds; mip maps fade it out with distance. */
function cloth(material: MeshStandardMaterial, relief: Texture, tiles: number, strength: number): Material {
  if (runtime.webgpu) return gpuCloth(material, relief, tiles, strength);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.threadMap = { value: relief };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <normalmap_pars_fragment>", "#include <normalmap_pars_fragment>\nuniform sampler2D threadMap;")
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        vec2 threads = texture2D( threadMap, vNormalMapUv * ${tiles.toFixed(1)} ).xy * 2.0 - 1.0;
        normal = normalize( normal + ( tbn[ 0 ] * threads.x + tbn[ 1 ] * threads.y ) * ${strength.toFixed(2)} );`,
      );
  };
  material.customProgramCacheKey = () => `character-cloth-${tiles}`;
  return material;
}
