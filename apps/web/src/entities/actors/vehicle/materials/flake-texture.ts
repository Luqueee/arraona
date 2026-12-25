import { DataTexture, RepeatWrapping, RGBAFormat, LinearFilter, LinearMipmapLinearFilter } from "three";

/** Share pixels across cars, but keep independent GPU texture lifetimes. */
let flakePixels: Uint8Array | undefined;

/** Generate the same clear-coat microstructure for every paint finish. */
function makeFlakes(size: number) {
  const data = new Uint8Array(size * size * 4);
  let seed = 1;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 128 + (random() - 0.5) * 150;
    data[i + 1] = 128 + (random() - 0.5) * 150;
    data[i + 2] = 235;
    data[i + 3] = 255;
  }
  return data;
}

/** Normal map of tiny randomly tilted flakes, seen under the clear coat. */
export function flakeTexture() {
  const size = 256;
  flakePixels ??= makeFlakes(size);
  const texture = new DataTexture(flakePixels, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  // The body's UVs are in metres: one tile covers 14 cm.
  texture.repeat.set(7, 7);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}
