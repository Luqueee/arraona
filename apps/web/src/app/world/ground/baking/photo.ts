import sharp from "sharp";

import { saveColor, saveNormal } from "./output";
import { toLinear, toSrgb, clamp } from "./pixels";
export const CACHE = "data/cache/ground";
const HEADERS = { "User-Agent": "arraona-build" };
type FileTree = Record<string, Record<string, Record<string, { url: string }>>>;

/** Reuse cached Poly Haven maps before requesting the 2K asset. */
async function source(id: string, map: "Diffuse" | "nor_gl" | "arm"): Promise<string> {
  const ext = map === "nor_gl" ? "png" : "jpg";
  const path = `${CACHE}/${id}_${{ Diffuse: "diff", nor_gl: "nor", arm: "arm" }[map]}.${ext}`;
  if (await Bun.file(path).exists()) return path;
  const files = (await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: HEADERS })).json()) as FileTree;
  const url = files[map]?.["2k"]?.[ext]?.url;
  if (!url) throw new Error(`Poly Haven has no ${map} for ${id}`);
  await Bun.write(path, await (await fetch(url, { headers: HEADERS })).arrayBuffer());
  return path;
}
/** Tileable box blur of one interleaved channel, three passes. */
function blurred(src: Float32Array, size: number, radius: number): Float32Array {
  let from = src;
  for (let pass = 0; pass < 6; pass++) {
    const stride = pass % 2 ? size : 1;
    const across = pass % 2 ? 1 : size;
    const to = new Float32Array(size * size);
    for (let a = 0; a < size; a++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += from[a * across + ((k + size) % size) * stride]!;
      for (let b = 0; b < size; b++) {
        to[a * across + b * stride] = sum / (2 * radius + 1);
        sum +=
          from[a * across + ((b + radius + 1) % size) * stride]! -
          from[a * across + ((b - radius + size) % size) * stride]!;
      }
    }
    from = to;
  }
  return from;
}

/**
 * Scales a photo so its mean linear colour becomes `mean`, keeping `keep` of its own hue variation. Light and dark
 * areas wider than a tenth of the picture are evened out: seen from above they are what gives the repetition away.
 */
export async function photo(
  name: string,
  id: string,
  size: number,
  mean: [number, number, number],
  keep = 1,
  even = 0.85,
) {
  const raw = (path: string) =>
    sharp(path).resize(size, size, { kernel: "lanczos3" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
  const [color, normal, arm] = await Promise.all([
    raw(await source(id, "Diffuse")),
    raw(await source(id, "nor_gl")),
    raw(await source(id, "arm")),
  ]);
  const average = [0, 0, 0];
  for (let i = 0; i < color.length; i++) average[i % 3]! += toLinear(color[i]! / 255) / (size * size);
  const grey = (average[0]! + average[1]! + average[2]!) / 3;
  const light = new Float32Array(size * size);
  for (let i = 0; i < color.length; i++) light[Math.floor(i / 3)]! += toLinear(color[i]! / 255) / 3 / grey;
  const broad = blurred(light, size, Math.round(size / 40));
  const out = new Uint8Array(color.length);
  const own = new Float64Array(3);
  const nr = new Uint8Array(color.length);
  for (let i = 0; i < color.length; i += 3) {
    const ao = 0.4 + (0.6 * arm[i]!) / 255;
    for (let k = 0; k < 3; k++) own[k] = toLinear(color[i + k]! / 255);
    const luma = (own[0]! + own[1]! + own[2]!) / 3 / grey;
    for (let k = 0; k < 3; k++) {
      const relative = (own[k]! / average[k]!) * keep + luma * (1 - keep);
      out[i + k] = Math.round(255 * toSrgb(clamp((mean[k]! * relative * ao) / broad[i / 3]! ** even)));
    }
    nr[i] = normal[i]!;
    nr[i + 1] = normal[i + 1]!;
    nr[i + 2] = arm[i + 1]!;
  }
  await saveColor(name, size, out, 82);
  await saveNormal(name, size, nr);
}
