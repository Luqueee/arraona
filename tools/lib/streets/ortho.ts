import sharp from "sharp";
import { HALF } from "../../../app/game/contracts";
import { CELL_CACHE, ORIGIN, REACH } from "../cell";
import { download } from "./fetch";

const PX = 10;
const SIZE = 2 * REACH * PX;
const TILE = 250;
/** Tiles across the cell; one more goes around them. */
const TILES = (2 * HALF) / TILE;

/** Luminance of the current ICGC orthophoto, 10 px/m over the cell and its margin, row 0 north. */
export async function loadLuminance(): Promise<Uint8Array> {
  const out = new Uint8Array(SIZE * SIZE);
  const side = TILE * PX;
  const rim = (REACH - HALF) * PX;
  for (let r = -1; r <= TILES; r++)
    for (let c = -1; c <= TILES; c++) {
      const e = ORIGIN.e - HALF + c * TILE;
      const n = ORIGIN.n + HALF - (r + 1) * TILE;
      const path = await download(
        `${CELL_CACHE}/streets_ortho/${r}_${c}.jpg`,
        "https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms?service=WMS&version=1.1.1&request=GetMap" +
          `&layers=ortofoto_color_vigent&styles=&srs=EPSG:25831&format=image/jpeg&width=${side}&height=${side}` +
          `&bbox=${e},${n},${e + TILE},${n + TILE}`,
      );
      const { data } = await sharp(path).greyscale().raw().toBuffer({ resolveWithObject: true });
      const left = rim + c * side;
      const from = Math.max(0, -left);
      const to = Math.min(side, SIZE - left);
      for (let y = 0; y < side; y++) {
        const row = rim + r * side + y;
        if (row >= 0 && row < SIZE) out.set(data.subarray(y * side + from, y * side + to), row * SIZE + left + from);
      }
    }
  return out;
}

/** Strength of a zebra's 1 m rhythm across the street, as relative contrast, and its share of all the variation. */
export function stripes(
  image: Uint8Array,
  x: number,
  z: number,
  across: [number, number],
  length: number,
): { contrast: number; purity: number } {
  const STEP = 0.1;
  // Two stripes cannot show a rhythm.
  if (length < 2.4) return { contrast: 0, purity: 0 };
  const n = Math.floor((length - 0.8) / STEP);
  const row = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i - (n - 1) / 2) * STEP;
    let sum = 0;
    for (let v = -1; v <= 1.01; v += 0.2) {
      const c = Math.floor((x + across[0] * u - across[1] * v + HALF) * PX) + (REACH - HALF) * PX;
      const r = Math.floor((z + across[1] * u + across[0] * v + HALF) * PX) + (REACH - HALF) * PX;
      if (r < 0 || c < 0 || r >= SIZE || c >= SIZE) return { contrast: 0, purity: 0 };
      sum += image[r * SIZE + c]!;
    }
    row[i] = sum / 11;
  }
  // Shadows and tyre marks vary slowly; removing a 1 m average leaves the stripes.
  const wave = new Float64Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    let mean = 0;
    let k = 0;
    for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++, k++) mean += row[j]!;
    mean /= k;
    wave[i] = (row[i]! - mean) / Math.max(20, mean);
    energy += wave[i]! ** 2;
  }
  let best = 0;
  for (let period = 0.85; period <= 1.2; period += 0.05) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      re += wave[i]! * Math.cos((2 * Math.PI * i * STEP) / period);
      im += wave[i]! * Math.sin((2 * Math.PI * i * STEP) / period);
    }
    best = Math.max(best, Math.hypot(re, im));
  }
  return { contrast: (2 * best) / n, purity: energy ? (2 * best ** 2) / (n * energy) : 0 };
}
