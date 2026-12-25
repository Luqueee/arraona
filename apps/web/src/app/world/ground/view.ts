import {
  DataTexture,
  type IUniform,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  Vector4,
  type WebGLRenderer,
} from "three";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { graphicsFingerprint } from "@arraona/shared";
import { litGround } from "./irradiance";
import { TailSpill } from "./tail-spill";
import { symbolSheet } from "../../signs/symbol-art";
import type { ChunkOptions } from "../chunk-mesh";
import { nextFrame } from "@arraona/world";
import { LAYERS, type GroundLayer as Layer } from "@arraona/engine";
import { createMaterial } from "./materials/surface";
import { type Photo, TEXTURE_NAMES, TEXTURES, type TextureSet } from "./materials/textures";

type Compressed = { loader: KTX2Loader; entries: Record<string, { source: string; hash: string; colorSpace: string }> };

async function loadCompressedTexture(
  name: keyof typeof TEXTURES,
  blob: Blob,
  signal: AbortSignal,
  compressed: Compressed,
) {
  const entry = compressed.entries[name];
  if (!entry || entry.colorSpace !== (name.endsWith("_c") ? "srgb" : "linear")) return;
  try {
    const source = new Uint8Array(await blob.arrayBuffer());
    if ((await graphicsFingerprint(source)) !== entry.source) return;
    const derived = await fetch(`/world/ground-ktx2/${name}.ktx2`, { signal });
    if (!derived.ok) return;
    const bytes = await derived.arrayBuffer();
    if ((await graphicsFingerprint(new Uint8Array(bytes))) !== entry.hash) return;
    const { promise, resolve, reject } = Promise.withResolvers<Texture>();
    compressed.loader.parse(bytes, resolve, reject);
    const texture = await promise;
    if (signal.aborted) {
      texture.dispose();
      signal.throwIfAborted();
    }
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = 8;
    if (name.endsWith("_c")) texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  } catch {
    signal.throwIfAborted();
  }
}

async function loadCompressedManifest(gl: WebGLRenderer, signal: AbortSignal): Promise<Compressed | undefined> {
  try {
    const response = await fetch("/world/ground-ktx2/manifest.json", { signal });
    if (!response.ok) return;
    const manifest = await response.json();
    if (
      manifest.version !== 1 ||
      manifest.encoder !== "basisu-uastc" ||
      !manifest.entries ||
      typeof manifest.entries !== "object"
    )
      return;
    const loader = new KTX2Loader().setTranscoderPath("/world/ground-ktx2/").detectSupport(gl);
    return { loader, entries: manifest.entries };
  } catch {
    signal.throwIfAborted();
  }
}

/** Decodes off the main thread, which an <img> would only do on upload. */
async function loadTexture(
  name: keyof typeof TEXTURES,
  signal: AbortSignal,
  compressed?: Compressed,
): Promise<Texture> {
  const response = await fetch(TEXTURES[name], { signal });
  if (!response.ok) throw new Error(`${TEXTURES[name]}: HTTP ${response.status}`);
  const blob = await response.blob();
  const entry = compressed?.entries[name];
  if (entry && entry.colorSpace === (name.endsWith("_c") ? "srgb" : "linear")) {
    const texture = await loadCompressedTexture(name, blob, signal, compressed!);
    if (texture) return texture;
  }
  const image = await createImageBitmap(blob, {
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
  const compressed = new URLSearchParams(location.search).has("ktx2")
    ? await loadCompressedManifest(gl, signal)
    : undefined;
  let textures: Texture[];
  try {
    textures = await Promise.all(TEXTURE_NAMES.map((name) => loadTexture(name, signal, compressed)));
  } finally {
    compressed?.loader.dispose();
  }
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
        if (texture.image instanceof ImageBitmap) texture.image.close();
      }
    },
  };
}
