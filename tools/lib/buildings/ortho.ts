import sharp from "sharp";
import { HALF } from "../../../app/game/contracts";
import { download } from "../streets/fetch";
import { toUtm, CELL_CACHE } from "../cell";
import type { RawPart } from "./catastro";
import { bounds, inPolygon, percentile, wallDistance } from "./geom";
import { type RoofGrid, roofAt } from "./roof";

const WMS = "https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms";
const TILE_M = 512;
const TILE_PX = 2048;
/** Tiles per side: an even number, the square and a few metres around it. */
const TILES = 2 * Math.ceil((HALF + 8) / TILE_M);
const EXTENT = (TILES * TILE_M) / 2;
export const ORTHO_PX = TILES * TILE_PX;
export const ORTHO_RES = TILE_M / TILE_PX;
export const ORTHO_X0 = -EXTENT;
/** Darker than any roofing in the photo. */
const DEEP_SHADE = 62;

/** sRGB pixels of the square [-EXTENT, EXTENT]^2, row 0 north. */
export async function loadOrtho(): Promise<Uint8Array> {
  const out = new Uint8Array(ORTHO_PX * ORTHO_PX * 3);
  const tiles = Array.from({ length: TILES * TILES }, async (_, k) => {
    const col = k % TILES;
    const row = Math.floor(k / TILES);
    const [w, n] = toUtm(-EXTENT + col * TILE_M, -EXTENT + row * TILE_M);
    const path = `${CELL_CACHE}/ortho/vigent_${w}_${n}_${TILE_PX}.jpg`;
    const query = new URLSearchParams({
      SERVICE: "WMS",
      VERSION: "1.3.0",
      REQUEST: "GetMap",
      LAYERS: "ortofoto_color_vigent",
      STYLES: "",
      CRS: "EPSG:25831",
      BBOX: [w, n - TILE_M, w + TILE_M, n].join(","),
      WIDTH: String(TILE_PX),
      HEIGHT: String(TILE_PX),
      FORMAT: "image/jpeg",
    });
    await download(path, `${WMS}?${query}`);
    const px = await sharp(path).removeAlpha().raw().toBuffer();
    if (px.length !== TILE_PX * TILE_PX * 3) throw new Error(`${path}: unexpected image`);
    for (let y = 0; y < TILE_PX; y++)
      out.set(
        px.subarray(y * TILE_PX * 3, (y + 1) * TILE_PX * 3),
        ((row * TILE_PX + y) * ORTHO_PX + col * TILE_PX) * 3,
      );
  });
  await Promise.all(tiles);
  return out;
}

type Rgb = [number, number, number];

const luma = (c: ArrayLike<number>, o = 0) => 0.2126 * c[o]! + 0.7152 * c[o + 1]! + 0.0722 * c[o + 2]!;

function medianColor(px: Rgb[]): Rgb {
  const channel = (k: 0 | 1 | 2) =>
    percentile(
      px.map((p) => p[k]).sort((a, b) => a - b),
      0.5,
    );
  return [channel(0), channel(1), channel(2)];
}

interface Sun {
  /** Unit vector on the ground towards the sun. */
  x: number;
  z: number;
  /** Rise per metre travelled towards the sun. */
  rise: number;
}

const SHADOW_REACH = 45;

function shaded(grid: RoofGrid, sun: Sun, x: number, z: number, alt: number): boolean {
  for (let d = 0.75; d < SHADOW_REACH; d += 0.5) {
    const other = roofAt(grid, x + sun.x * d, z + sun.z * d);
    if (other > alt + 0.35 + d * sun.rise) return true;
  }
  return false;
}

/** The photo carries no capture time: take the sun position whose cast shadows best explain the dark roof pixels. */
function findSun(ortho: Uint8Array, grid: RoofGrid): Sun {
  const probes: { x: number; z: number; alt: number; l: number }[] = [];
  const edge = HALF - 70;
  for (let z = -edge; z < edge; z += 4.7)
    for (let x = -edge; x < edge; x += 4.7) {
      const alt = roofAt(grid, x, z);
      if (Number.isNaN(alt)) continue;
      const o = (Math.floor((z - ORTHO_X0) / ORTHO_RES) * ORTHO_PX + Math.floor((x - ORTHO_X0) / ORTHO_RES)) * 3;
      probes.push({ x, z, alt, l: Math.min(200, luma(ortho, o)) });
    }
  const mean = probes.reduce((s, p) => s + p.l, 0) / probes.length;
  let best: Sun = { x: 0, z: 1, rise: 1 };
  let bestScore = -Infinity;
  const search = (azimuths: number[], elevations: number[]) => {
    let winner = [0, 0];
    for (const a of azimuths)
      for (const e of elevations) {
        const sun = {
          x: Math.sin((a * Math.PI) / 180),
          z: -Math.cos((a * Math.PI) / 180),
          rise: Math.tan((e * Math.PI) / 180),
        };
        let n = 0;
        let sum = 0;
        for (const p of probes)
          if (shaded(grid, sun, p.x, p.z, p.alt)) {
            n++;
            sum += p.l - mean;
          }
        // Point-biserial correlation up to a constant.
        const score = -sum / Math.sqrt(Math.max(1, n) * (probes.length - n + 1));
        if (score > bestScore) {
          bestScore = score;
          best = sun;
          winner = [a, e];
        }
      }
    return winner;
  };
  const range = (from: number, to: number, step: number) =>
    Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
  const [a, e] = search(range(60, 300, 12), range(25, 73, 8));
  search(range(a! - 9, a! + 9, 3), range(e! - 6, e! + 6, 2));
  return best;
}

/**
 * Sunlit roof colour per part: the median of its sunlit pixels. Roofs with no sun are scaled by the sun/shade ratio
 * measured on the roofs of the same photo that have both.
 */
export function roofColors(
  ortho: Uint8Array,
  parts: RawPart[],
  grid: RoofGrid | null,
): { hex: string[]; lifted: number } {
  const sun = grid && findSun(ortho, grid);
  const ratios: [number[], number[], number[]] = [[], [], []];
  const colors = parts.map((p): { c: Rgb; lit: boolean } | null => {
    const b = bounds(p.ring);
    for (const inset of [0.8, 0.3, 0]) {
      const lit: Rgb[] = [];
      const dark: Rgb[] = [];
      for (let row = Math.floor((b.z0 - ORTHO_X0) / ORTHO_RES); row <= (b.z1 - ORTHO_X0) / ORTHO_RES; row++)
        for (let col = Math.floor((b.x0 - ORTHO_X0) / ORTHO_RES); col <= (b.x1 - ORTHO_X0) / ORTHO_RES; col++) {
          if (row < 0 || col < 0 || row >= ORTHO_PX || col >= ORTHO_PX) continue;
          const x = ORTHO_X0 + (col + 0.5) * ORTHO_RES;
          const z = ORTHO_X0 + (row + 0.5) * ORTHO_RES;
          if (!inPolygon(p, x, z) || (inset > 0 && wallDistance(p, x, z) < inset)) continue;
          const o = (row * ORTHO_PX + col) * 3;
          const alt = grid ? roofAt(grid, x, z) : NaN;
          // No roof measured here: a light well, whose floor says nothing about the roof.
          if (grid && inset > 0 && Number.isNaN(alt)) continue;
          (grid && sun && shaded(grid, sun, x, z, alt) ? dark : lit).push([ortho[o]!, ortho[o + 1]!, ortho[o + 2]!]);
        }
      if (lit.length + dark.length < 12) continue;
      if (lit.length > 80 && dark.length > 80) {
        const l = medianColor(lit);
        const d = medianColor(dark);
        ([0, 1, 2] as const).forEach((k) => ratios[k].push(l[k] / Math.max(1, d[k])));
      }
      if (lit.length >= 10 && lit.length * 8 > dark.length) {
        const c = medianColor(lit);
        // Still dark: a slope facing away from the sun, or shade from something the LiDAR did not see.
        return { c, lit: luma(c) > DEEP_SHADE };
      }
      const c = medianColor(dark);
      return { c, lit: luma(c) > 1.5 * DEEP_SHADE };
    }
    return null;
  });
  const gain = ratios.map((r) =>
    r.length
      ? percentile(
          r.sort((m, n) => m - n),
          0.5,
        )
      : 1.8,
  );
  let lifted = 0;
  const hex = colors.map((entry) => {
    if (!entry) return "#b08a74";
    if (!entry.lit) lifted++;
    const c = entry.c.map((v, k) => Math.round(Math.min(235, entry.lit ? v : v * gain[k]!)));
    return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  });
  return { hex, lifted };
}
