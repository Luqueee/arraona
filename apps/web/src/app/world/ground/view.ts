import {
  DataTexture,
  type IUniform,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  Vector4,
  type WebGLRenderer,
} from "three";
import { litGround } from "./irradiance";
import { TailSpill } from "./tail-spill";
import { symbolSheet } from "../../signs/symbol-art";
import type { ChunkOptions } from "../chunk-mesh";
import { nextFrame } from "@arraona/world";
import { LAYERS, type GroundLayer as Layer } from "@arraona/engine";
import { createMaterial } from "./materials/surface";
import { type Photo, TEXTURE_NAMES, TEXTURES, type TextureSet } from "./materials/textures";

/** Decodes off the main thread, which an <img> would only do on upload. */
async function loadTexture(name: keyof typeof TEXTURES, signal: AbortSignal): Promise<Texture<ImageBitmap>> {
  const response = await fetch(TEXTURES[name], { signal });
  if (!response.ok) throw new Error(`${TEXTURES[name]}: HTTP ${response.status}`);
  const image = await createImageBitmap(await response.blob(), {
    imageOrientation: "flipY",
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const texture = new Texture(image);
  texture.flipY = false;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  if (name.endsWith("_c")) texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export interface GroundView {
  spill: TailSpill;
  /** How each layer is drawn. */
  options: Record<Layer, ChunkOptions>;
  forCell(layer: Layer, map: DataTexture, night: IUniform<number>): ChunkOptions;
  /** Seen on the layer called apron. The far view fills it in. */
  photo: Photo;
  dispose(): void;
}

export async function loadGroundView(gl: WebGLRenderer, signal: AbortSignal): Promise<GroundView> {
  const textures = await Promise.all(TEXTURE_NAMES.map((name) => loadTexture(name, signal)));
  const set = {} as TextureSet;
  for (const [i, name] of TEXTURE_NAMES.entries()) {
    set[name] = textures[i]!;
    await nextFrame();
    signal.throwIfAborted();
    gl.initTexture(textures[i]!);
  }
  set.symbols = await symbolSheet();
  gl.initTexture(set.symbols);
  // Dry soil everywhere until the photograph is there.
  const soil = new DataTexture(new Uint8Array([150, 134, 113, 255]), 1, 1);
  soil.colorSpace = SRGBColorSpace;
  soil.needsUpdate = true;
  const photo: Photo = { map: { value: soil }, frame: { value: new Vector4(-1e6, -1e6, 2e6, 2e6) } };
  const spill = new TailSpill();
  function forCell(layer: Layer, map?: DataTexture, night?: IUniform<number>): ChunkOptions {
    const material = createMaterial(layer, set, photo);
    litGround(material, layer === "asphalt", { spill, map, night });
    return { material, order: layer === "marking" ? 1 : layer === "cover" ? 2 : 0 };
  }
  const options = Object.fromEntries(LAYERS.map((layer) => [layer, forCell(layer)])) as Record<Layer, ChunkOptions>;
  return {
    options,
    spill,
    forCell,
    photo,
    dispose() {
      for (const { material } of Object.values(options)) material.dispose();
      soil.dispose();
      set.symbols.dispose();
      for (const texture of textures) {
        texture.dispose();
        texture.image.close();
      }
    },
  };
}
