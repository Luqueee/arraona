import { type CellId, cellCentre, HALF } from "../../game/contracts";
import { useCells } from "../../game/world/cells";
import type { View } from "./cityMap";
import type { MapTheme } from "./mapTheme";
import { type Answers, type Asked, type Question, type Questions, type Reply, TILE, TILE_MARGIN } from "./mapProtocol";

// The page's side of the map: asks the worker for tiles and names and keeps the tiles.

let worker: Worker | null = null;
let lastId = 0;
const waiting = new Map<number, { resolve: (result: never) => void; reject: (cause: Error) => void }>();

export function ask<K extends Question>(question: K, about: Questions[K]): Promise<Answers[K]> {
  if (!worker) {
    worker = new Worker(new URL("./mapWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const asker = waiting.get(data.id)!;
      waiting.delete(data.id);
      if ("error" in data) asker.reject(new Error(data.error));
      else asker.resolve(data.result as never);
    };
  }
  const id = ++lastId;
  const { promise, resolve, reject } = Promise.withResolvers<Answers[K]>();
  waiting.set(id, { resolve, reject });
  worker.postMessage({ id, question, about } satisfies Asked<K>);
  return promise;
}

/** The cells that exist within a rectangle of the map. */
export function cellsIn(minX: number, minZ: number, maxX: number, maxZ: number): CellId[] {
  return useCells.getState().known.filter((id) => {
    const { x, z } = cellCentre(id);
    return x + HALF > minX && x - HALF < maxX && z + HALF > minZ && z - HALF < maxZ;
  });
}

/** Far enough to find a street with cars from any door. */
const NEAR = 400;
export const cellsNear = (x: number, z: number, reach = NEAR) => cellsIn(x - reach, z - reach, x + reach, z + reach);

/** Whether the map ends within `margin` metres of a point. */
export function atEdge(x: number, z: number, margin: number): boolean {
  return [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ].some(([dx, dz]) => cellsNear(x + dx! * margin, z + dz! * margin, 0.01).length === 0);
}

// ---------- tiles ----------

const MIN_LEVEL = -4;
const MAX_LEVEL = 4;
/** Lies under every north-up plan, so that no part of it is ever empty: a tile is 2 km. */
const BASE_LEVEL = -2;
/** About 1 MB each. */
const MAX_TILES = 150;
const MAX_IN_FLIGHT = 3;
/** A failed tile is asked for again after this long, and one that is no longer looked at is forgotten, ms. */
const RETRY = 4000;
const STALE = 400;

const tiles = new Map<string, { image: ImageBitmap; used: number }>();
const wanted = new Map<string, { about: Questions["tile"]; at: number }>();
const failed = new Map<string, number>();
const inFlight = new Set<string>();
const listeners = new Set<() => void>();

/** Runs `listener` each time a tile arrives, until the returned function is called. */
export function onTile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Resolution level for a scale in device pixels per metre: 2 ** level, enlarged a sixth at most. */
export const levelFor = (scale: number) => Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.ceil(Math.log2(scale) - 0.22)));

function request() {
  const now = performance.now();
  while (inFlight.size < MAX_IN_FLIGHT) {
    // The coarsest first: it stands in for all the finer ones it covers.
    let next: [key: string, about: Questions["tile"]] | null = null;
    for (const [key, { about, at }] of wanted)
      if (at < now - STALE) wanted.delete(key);
      else if (!next || about.resolution < next[1].resolution) next = [key, about];
    if (!next) return;
    const [key, about] = next;
    wanted.delete(key);
    inFlight.add(key);
    ask("tile", about)
      .then((picture) => createImageBitmap(picture))
      .then(
        (image) => {
          tiles.set(key, { image, used: performance.now() });
          if (tiles.size > MAX_TILES) dropOldest();
          for (const listener of listeners) listener();
        },
        () => void failed.set(key, performance.now()),
      )
      .finally(() => {
        inFlight.delete(key);
        request();
      });
  }
}

/** Never one that is on the screen: a huge one may need more than MAX_TILES, and would ask for them forever. */
function dropOldest() {
  let oldest = "";
  let used = performance.now() - STALE;
  for (const [key, tile] of tiles)
    if (tile.used < used) {
      used = tile.used;
      oldest = key;
    }
  tiles.get(oldest)?.image.close();
  tiles.delete(oldest);
}

/**
 * Paints the city over a rectangle of the map. The context must already map metres to pixels. Tiles still to come are
 * replaced by the same one at the other time of day, or by a coarser one.
 */
export function drawTiles(
  ctx: CanvasRenderingContext2D,
  { id: theme }: MapTheme,
  level: number,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
) {
  const now = performance.now();
  const resolution = 2 ** level;
  const side = TILE / resolution;
  const margin = TILE_MARGIN / resolution;
  for (let j = Math.floor(minZ / side); j * side < maxZ; j++)
    for (let i = Math.floor(minX / side); i * side < maxX; i++) {
      const key = `${theme} ${level} ${i} ${j}`;
      const x = i * side;
      const z = j * side;
      const tile = tiles.get(key);
      if (tile) {
        tile.used = now;
        ctx.drawImage(tile.image, x - margin, z - margin, side + 2 * margin, side + 2 * margin);
        continue;
      }
      const cells = cellsIn(x - margin, z - margin, x + side + margin, z + side + margin);
      if (cells.length === 0) continue;
      const waitingFor = wanted.get(key);
      if (waitingFor) waitingFor.at = now;
      else if (!inFlight.has(key) && now - (failed.get(key) ?? -Infinity) > RETRY)
        wanted.set(key, { about: { cells, theme, x, z, resolution }, at: now });
      const other = tiles.get(`${theme === "day" ? "night" : "day"} ${level} ${i} ${j}`);
      if (other) {
        other.used = now;
        ctx.drawImage(other.image, x - margin, z - margin, side + 2 * margin, side + 2 * margin);
        continue;
      }
      for (let up = 1; level - up >= MIN_LEVEL; up++) {
        const parent = tiles.get(`${theme} ${level - up} ${i >> up} ${j >> up}`);
        if (!parent) continue;
        parent.used = now;
        const part = TILE / 2 ** up;
        const sx = TILE_MARGIN + (i - ((i >> up) << up)) * part;
        const sy = TILE_MARGIN + (j - ((j >> up) << up)) * part;
        ctx.drawImage(parent.image, sx, sy, part, part, x, z, side, side);
        break;
      }
    }
  if (wanted.size > 0) request();
}

/** Fills the canvas with the city, north up. `paintOver` draws in metres on top. */
export function drawPlan(
  ctx: CanvasRenderingContext2D,
  theme: MapTheme,
  { x, z, scale }: View,
  dpr: number,
  paintOver?: (scale: number) => void,
) {
  const { width, height } = ctx.canvas;
  const s = scale * dpr;
  const reachX = width / 2 / s;
  const reachZ = height / 2 / s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = theme.outside;
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(s, 0, 0, s, width / 2 - x * s, height / 2 - z * s);
  const level = levelFor(s);
  if (level > BASE_LEVEL) drawTiles(ctx, theme, BASE_LEVEL, x - reachX, z - reachZ, x + reachX, z + reachZ);
  drawTiles(ctx, theme, level, x - reachX, z - reachZ, x + reachX, z + reachZ);
  paintOver?.(s);
}
