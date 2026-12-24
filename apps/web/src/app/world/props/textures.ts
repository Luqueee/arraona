import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  UnsignedByteType,
} from "three";

export const TREE_LAYERS = 11;
/** First foliage layer; everything below it is bark. */
export const LEAF_LAYER = 5;
export const FURNITURE_LAYERS = 11;
export const FABRIC_LAYER = 7;
export const SHRUB_LAYER = 9;
export const PRINT_LAYER = 10;
/** Billboard atlas grid. */
export const ATLAS = { columns: 8, rows: 4 } as const;

export interface Surfaces {
  /** sRGB colour with opacity in alpha. */
  color: DataArrayTexture;
  /** Tangent-space normals, linear. */
  normal: DataArrayTexture;
}

async function decode(name: string): Promise<ImageBitmap> {
  const atlas = name === "furniture_color" && import.meta.env.VITE_FURNITURE_COLOR_URL;
  const url = atlas || `/textures/props/${name}.webp`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
}

/** Rows on each side of a cut that compression may have contaminated. */
const CUT = 4;

/** Cuts a vertical strip of `layers` images into one RGBA array; `alpha` supplies the fourth channel. */
function slice(strip: ImageBitmap, alpha: ImageBitmap | null, layers: number): DataArrayTexture {
  const width = strip.width;
  const height = strip.height / layers;
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D canvas is not available");
  const read = (source: ImageBitmap, layer: number) => {
    context.drawImage(source, 0, -layer * height);
    return context.getImageData(0, 0, width, height).data;
  };
  const stride = width * 4;
  const size = stride * height;
  const data = new Uint8Array(size * layers);
  for (let layer = 0; layer < layers; layer++) {
    const offset = layer * size;
    data.set(read(strip, layer), offset);
    // Lossy compression blends neighbouring layers along the cut; tiled surfaces would show it as a line.
    for (let row = 0; row < CUT; row++) {
      data.copyWithin(offset + row * stride, offset + CUT * stride, offset + (CUT + 1) * stride);
      const last = offset + size - (CUT + 1) * stride;
      data.copyWithin(offset + size - (row + 1) * stride, last, last + stride);
    }
    if (!alpha) continue;
    const mask = read(alpha, layer);
    for (let i = 0; i < size; i += 4) data[offset + i + 3] = mask[i]!;
  }
  strip.close();
  alpha?.close();
  const texture = new DataArrayTexture(data, width, height, layers);
  texture.type = UnsignedByteType;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** `name`_color, `name`_alpha and `name`_normal become two array textures, so a whole family shares one material. */
export async function loadSurfaces(name: string, layers: number): Promise<Surfaces> {
  const [color, alpha, normal] = await Promise.all([
    decode(`${name}_color`),
    decode(`${name}_alpha`),
    decode(`${name}_normal`),
  ]);
  const surfaces = { color: slice(color, alpha, layers), normal: slice(normal, null, layers) };
  surfaces.color.colorSpace = SRGBColorSpace;
  surfaces.normal.colorSpace = NoColorSpace;
  return surfaces;
}
