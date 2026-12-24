import { existsSync, statSync } from "node:fs";
import sharp from "sharp";
import { ORIGIN, REACH } from "../../cell";
import { download } from "./fetch";

// Sabadell's 1:500 topographic base, only published as a composed map image. At 20 px/m its kerb lines are one
// pixel wide with a fixed grey, which makes them recoverable with ~5 cm accuracy.
const WMS =
  "https://geoserver.ajsabadell.cat/geoserver/btm/wms?service=WMS&version=1.1.1&request=GetMap" +
  "&layers=btm_composiciomapa&styles=&srs=EPSG:25831&format=image/png";
const PX = 20;
const TILE_M = 127.5;
const TILE_PX = TILE_M * PX;
/** Half a side of the eight by eight tiles in the middle, and how many go around them. */
export const CORE = 510;
const AROUND = 1;
const TILES = (2 * CORE) / TILE_M;

/** Grid resolution of everything derived from the map, metres. The grid covers [-REACH, REACH]. */
export const CELL = 0.1;
export const GRID = Math.round((2 * REACH) / CELL);
/** Cells between the edge of the grid and the tiles in the middle. */
export const RIM = Math.round((REACH - CORE) / CELL);

/** Bump when `classify` changes: decoded maps are cached under it. */
const CLASSES = 3;

export const enum Ink {
  None = 0,
  /** Mid-grey line work (kerbs, furniture) and the blue drain grates drawn over it. */
  Dark = 1,
  /** Pale grey line work: steps, patio walls, paving joints. */
  Pale = 2,
  Building = 3,
  Green = 4,
  /** Maroon line: edge of a carriageway level with its surroundings. */
  Flush = 5,
}

export async function loadInk(cacheDir: string): Promise<Uint8Array> {
  const tiles: Tile[] = [];
  for (let row = -AROUND; row < TILES + AROUND; row++)
    for (let col = -AROUND; col < TILES + AROUND; col++) {
      const e = ORIGIN.e - CORE + col * TILE_M;
      const n = ORIGIN.n + CORE - (row + 1) * TILE_M;
      tiles.push({
        row,
        col,
        path: `${cacheDir}/btm/${row}_${col}.png`,
        url: `${WMS}&bbox=${e},${n},${e + TILE_M},${n + TILE_M}&width=${TILE_PX}&height=${TILE_PX}`,
      });
    }
  await inParallel(
    3,
    tiles.filter((t) => !existsSync(t.path)),
    (t) => download(t.path, t.url),
  );

  const key = Bun.hash(`${CLASSES} ${tiles.map((t) => statSync(t.path).size).join()}`).toString(36);
  const decoded = Bun.file(`${cacheDir}/btm/ink-${key}.bin`);
  if (await decoded.exists()) return new Uint8Array(await decoded.arrayBuffer());
  const ink = new Uint8Array(GRID * GRID);
  await inParallel(6, tiles, (t) => decode(t, ink));
  await Bun.write(decoded, ink);
  return ink;
}

interface Tile {
  row: number;
  col: number;
  path: string;
  url: string;
}

async function inParallel<T>(workers: number, items: T[], work: (item: T) => Promise<unknown>): Promise<void> {
  const queue = items.slice();
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let item = queue.pop(); item; item = queue.pop()) await work(item);
    }),
  );
}

/** Each 10 cm cell takes the most telling of its four pixels. */
async function decode(tile: Tile, ink: Uint8Array): Promise<void> {
  const { data, info } = await sharp(tile.path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== TILE_PX || info.height !== TILE_PX) throw new Error(`${tile.path}: unexpected size, delete it`);
  // Lettering is the only black ink. Its strokes and their grey fringe are lifted off, which leaves gaps in the lines
  // underneath no wider than the ones between the dashes of a lowered kerb.
  const lettering = new Uint8Array(TILE_PX * TILE_PX);
  for (let i = 0; i < lettering.length; i++) {
    if (data[3 * i]! >= 60 || data[3 * i + 1]! >= 60 || data[3 * i + 2]! >= 60) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) lettering[i + dy * TILE_PX + dx] = 1;
  }
  const half = TILE_PX / 2;
  for (let y = 0; y < TILE_PX; y++)
    for (let x = 0; x < TILE_PX; x++) {
      const i = y * TILE_PX + x;
      if (data[3 * i] === 255 && data[3 * i + 1] === 255 && data[3 * i + 2] === 255) continue;
      let v = classify(data[3 * i]!, data[3 * i + 1]!, data[3 * i + 2]!);
      if (lettering[i] && v !== Ink.Building) v = Ink.None;
      const [r, c] = [RIM + tile.row * half + (y >> 1), RIM + tile.col * half + (x >> 1)];
      if (r < 0 || c < 0 || r >= GRID || c >= GRID) continue;
      const cell = r * GRID + c;
      if (rank[v]! > rank[ink[cell] as Ink]!) ink[cell] = v;
    }
}

const rank: Record<Ink, number> = {
  [Ink.None]: 0,
  [Ink.Pale]: 1,
  [Ink.Green]: 2,
  [Ink.Flush]: 3,
  [Ink.Dark]: 4,
  [Ink.Building]: 5,
};

function classify(r: number, g: number, b: number): Ink {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 14) {
    if (max < 175) return Ink.Dark;
    if (max < 242) return Ink.Pale;
    return Ink.None;
  }
  if (r < 221 && r > g + 11 && r < g + 50 && Math.abs(g - b) < 6 && g > 110) return Ink.Flush;
  if (r > 200 && r - b > 40 && g < 230) return Ink.Building;
  if (g > r + 25 && g > b + 25) return Ink.Green;
  // Drain grates sit on the kerb and hide it.
  if (b > r + 60 && b > g + 40) return Ink.Dark;
  return Ink.None;
}
