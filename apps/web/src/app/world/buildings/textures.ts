import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  type WebGLRenderer,
} from "three";
import { pause } from "./pause";
import { landmarkSigns } from "@arraona/engine";

const DIR = "/textures/buildings/";
const SIZE = 1024;
/** Order matches LAYER. */
const LAYERS = ["plaster", "plaster_rough", "brick", "brick_old", "stone", "concrete", "tile", "paving", "metal"];

export interface BuildingTextures {
  /** Albedo divided by its mean, halved. Multiply by twice the wanted colour. */
  color: DataArrayTexture;
  /** Normal x and y, roughness. */
  normal: DataArrayTexture;
  signs: Texture;
}

async function fetchBitmap(file: string, signal: AbortSignal, flip: boolean): Promise<ImageBitmap> {
  const response = await fetch(DIR + file, { signal });
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return createImageBitmap(await response.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
    imageOrientation: flip ? "flipY" : "from-image",
  });
}

/** Decodes and uploads one layer per task: the whole array at once would stall a frame for hundreds of milliseconds. */
async function loadArray(
  gl: WebGLRenderer,
  suffix: string,
  srgb: boolean,
  signal: AbortSignal,
): Promise<DataArrayTexture> {
  const bitmaps = await Promise.all(LAYERS.map((name) => fetchBitmap(name + suffix, signal, true)));
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D canvas unavailable");
  const layerBytes = SIZE * SIZE * 4;
  const data = new Uint8Array(layerBytes * LAYERS.length);
  const texture = new DataArrayTexture(data, SIZE, SIZE, LAYERS.length);
  texture.colorSpace = srgb ? SRGBColorSpace : LinearSRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  for (let i = 0; i < bitmaps.length; i++) {
    await pause();
    context.drawImage(bitmaps[i]!, 0, 0);
    bitmaps[i]!.close();
    data.set(context.getImageData(0, 0, SIZE, SIZE).data, i * layerBytes);
    await pause();
    texture.addLayerUpdate(i);
    texture.needsUpdate = true;
    gl.initTexture(texture);
  }
  return texture;
}

export async function loadBuildingTextures(gl: WebGLRenderer, signal: AbortSignal): Promise<BuildingTextures> {
  const color = await loadArray(gl, "_color.webp", true, signal);
  const normal = await loadArray(gl, "_nr.jpg", false, signal);
  const bitmap = withLandmarks(await fetchBitmap("signs.webp", signal, true));
  const signs = new Texture(bitmap as unknown as HTMLImageElement);
  signs.colorSpace = SRGBColorSpace;
  signs.flipY = false;
  signs.minFilter = LinearMipmapLinearFilter;
  signs.anisotropy = 8;
  signs.needsUpdate = true;
  await pause();
  gl.initTexture(signs);
  return { color, normal, signs };
}

function withLandmarks(bitmap: ImageBitmap) {
  const canvas = new OffscreenCanvas(2048, 2304);
  const c = canvas.getContext("2d")!;
  c.drawImage(bitmap, 0, 0);
  bitmap.close();
  landmarkSigns.forEach(([text, ink, bg], i) => {
    c.save();
    c.translate((i % 4) * 512, 2176 + Math.floor(i / 4) * 128);
    c.scale(1, -1);
    c.fillStyle = bg;
    c.fillRect(0, 0, 512, 128);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = ink;
    c.font = i === 0 ? "italic bold 80px cursive" : "bold 76px sans-serif";
    if (text === "Parc Taulí") {
      for (const [x, y, color] of [
        [62, 72, "#158770"],
        [94, 43, "#315a88"],
      ] as const) {
        c.fillStyle = color;
        c.beginPath();
        c.arc(x, y, 26, 0, 2 * Math.PI);
        c.fill();
      }
      c.fillStyle = ink;
      c.fillText(text, 310, 49, 344);
      c.font = "bold 25px sans-serif";
      c.fillText("Hospital Universitari", 310, 95);
    } else c.fillText(text, 256, 68, 476);
    c.restore();
  });
  return canvas.transferToImageBitmap();
}
