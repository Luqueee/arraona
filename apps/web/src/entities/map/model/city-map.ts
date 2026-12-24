import { CELL, type CellId, cellCentre, CHUNKS, chunkIndex, HALF, type Ring } from "@arraona/shared";
import {
  eachPoint,
  type Layer,
  type MapFile,
  type MapLandmark,
  type MapStreet,
  type OutlinesFile,
} from "@arraona/world";
import { isAvenue, type MapTheme } from "~/shared/map-theme";

// Drawing and lettering of the map. The heavy part runs in mapWorker.ts.

/** From the bottom up. */
const LAYERS: Layer[] = [
  "court",
  "green",
  "parking",
  // Under the walkways and roads of the bridges.
  "water",
  "sidewalk",
  "road",
  "pedestrian",
  "building",
  "landmark",
];

export const MAP_FONT = { family: "Sofia Sans Semi Condensed", url: "/fonts/sofia-sans-semi-condensed-700.woff2" };
export const mapFont = (px: number) => `700 ${px}px "${MAP_FONT.family}", sans-serif`;

interface Tile {
  path: Path2D;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** The outlines of a cell ready to draw, in map coordinates. */
export interface CellDrawing {
  x: number;
  z: number;
  tiles: Record<Layer, Tile[]>;
  /** Middle lines of the main roads. */
  avenues: { path: Path2D; width: number }[];
}

export interface Label {
  name: string;
  x: number;
  z: number;
  /** Canvas rotation that keeps the text upright with north up. */
  angle: number;
  /** Metres. */
  width: number;
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** The streets and buildings of a cell, moved to map coordinates. */
export function placesOf(id: CellId, { streets, landmarks }: MapFile): Pick<MapFile, "streets" | "landmarks"> {
  const { x, z } = cellCentre(id);
  return {
    streets: streets.map((street) => ({ ...street, path: street.path.map((v, i) => v + (i % 2 === 0 ? x : z)) })),
    landmarks: landmarks.map((landmark) => ({ ...landmark, x: landmark.x + x, z: landmark.z + z })),
  };
}

/** `streets` in map coordinates already. */
export function drawingOf(id: CellId, layers: OutlinesFile, streets: MapStreet[]): CellDrawing {
  const { x, z } = cellCentre(id);
  const tiles = Object.fromEntries(
    LAYERS.map((layer) => {
      const byChunk = new Array<Tile>(CHUNKS * CHUNKS);
      for (const shape of layers[layer] ?? []) {
        let tile: Tile | undefined;
        for (const packed of shape) {
          eachPoint(packed, (px, pz, first) => {
            // The whole shape goes where its outline starts, holes included.
            tile ??= byChunk[chunkIndex(px, pz)] ??= {
              path: new Path2D(),
              minX: Infinity,
              minZ: Infinity,
              maxX: -Infinity,
              maxZ: -Infinity,
            };
            const mapX = x + px;
            const mapZ = z + pz;
            if (first) tile.path.moveTo(mapX, mapZ);
            else tile.path.lineTo(mapX, mapZ);
            tile.minX = Math.min(tile.minX, mapX);
            tile.minZ = Math.min(tile.minZ, mapZ);
            tile.maxX = Math.max(tile.maxX, mapX);
            tile.maxZ = Math.max(tile.maxZ, mapZ);
          });
          tile?.path.closePath();
        }
      }
      return [layer, byChunk.filter(Boolean)];
    }),
  ) as CellDrawing["tiles"];

  const avenues = streets
    .filter(({ highway }) => isAvenue(highway))
    .map(({ path: points, width }) => {
      const path = new Path2D();
      for (let i = 0; i < points.length; i += 2) path.lineTo(points[i]!, points[i + 1]!);
      return { path, width };
    });
  return { x, z, tiles, avenues };
}

/** Fills everything that overlaps the rectangle. The context transform must already map metres to pixels at `scale`. */
export function drawCells(
  ctx: Context,
  cells: CellDrawing[],
  theme: MapTheme,
  scale: number,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
) {
  const { layers } = theme;
  ctx.fillStyle = layers.court;
  for (const { x, z } of cells) ctx.fillRect(x - HALF, z - HALF, CELL, CELL);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const eachTile = (layer: Layer, draw: (path: Path2D) => void) => {
    for (const { tiles } of cells)
      for (const tile of tiles[layer]) {
        if (tile.maxX < minX || tile.minX > maxX || tile.maxZ < minZ || tile.minZ > maxZ) continue;
        draw(tile.path);
      }
  };
  // Layer by layer over all the cells: buildings reach over the border of their own.
  for (const layer of LAYERS) {
    if (layer === "road") {
      // Under the roads of every cell, so that no edge crosses a street where one cell meets the next.
      ctx.lineWidth = 2.4 / scale;
      ctx.strokeStyle = theme.roadEdge;
      eachTile(layer, (path) => ctx.stroke(path));
    }
    // A hairline in the fill colour closes the antialiasing seams between neighbouring polygons.
    ctx.lineWidth = 0.8 / scale;
    ctx.fillStyle = layers[layer];
    ctx.strokeStyle = layer === "building" && scale > 2 ? theme.buildingEdge : layers[layer];
    eachTile(layer, (path) => {
      ctx.fill(path);
      ctx.stroke(path);
    });
    if (layer === "road") drawAvenues(ctx, cells, theme);
  }
}

/** The colour of the main roads, kept within the carriageway. */
function drawAvenues(ctx: Context, cells: CellDrawing[], theme: MapTheme) {
  for (const { tiles, avenues } of cells) {
    if (avenues.length === 0) continue;
    const road = new Path2D();
    for (const { path } of tiles.road) road.addPath(path);
    ctx.save();
    ctx.clip(road);
    ctx.strokeStyle = theme.avenue;
    for (const { path, width } of avenues) {
      // A little wider than measured, for the clip to cut.
      ctx.lineWidth = width + 1.5;
      ctx.stroke(path);
    }
    ctx.restore();
  }
}

// ---------- names ----------

/** Ways of one street joined end to end, across cells too. */
export interface Chain {
  name: string;
  points: Ring;
  /** Distance from the start to each vertex. */
  at: number[];
  length: number;
}

/** Longest first, which is also label priority. */
export function joinStreets(streets: MapStreet[]): Chain[] {
  const byName = new Map<string, Ring[]>();
  for (const { name, path } of streets) {
    if (!name || path.length < 4) continue;
    const paths = byName.get(name);
    if (paths) paths.push(path);
    else byName.set(name, [path]);
  }

  const chains: Chain[] = [];
  for (const [name, pool] of byName) {
    while (pool.length > 0) {
      let points = pool.pop()!;
      for (let i = 0; i < pool.length;) {
        const joined = join(points, pool[i]!);
        if (joined) {
          points = joined;
          pool.splice(i, 1);
          i = 0;
        } else i++;
      }
      const at = [0];
      for (let i = 2; i < points.length; i += 2)
        at.push(at.at(-1)! + Math.hypot(points[i]! - points[i - 2]!, points[i + 1]! - points[i - 1]!));
      chains.push({ name, points, at, length: at.at(-1)! });
    }
  }
  return chains.sort((a, b) => b.length - a.length);
}

/** `a` extended by `b` when they share an end point, null otherwise. */
function join(a: Ring, b: Ring): Ring | null {
  const touches = (ax: number, az: number, bx: number, bz: number) => Math.abs(ax - bx) + Math.abs(az - bz) < 0.5;
  const [a0x, a0z] = a as [number, number];
  const [b0x, b0z] = b as [number, number];
  const a1x = a.at(-2)!;
  const a1z = a.at(-1)!;
  const b1x = b.at(-2)!;
  const b1z = b.at(-1)!;
  if (touches(a1x, a1z, b0x, b0z)) return [...a, ...b.slice(2)];
  if (touches(b1x, b1z, a0x, a0z)) return [...b, ...a.slice(2)];
  if (touches(a1x, a1z, b1x, b1z)) return [...a, ...reversed(b).slice(2)];
  if (touches(a0x, a0z, b0x, b0z)) return [...reversed(b), ...a.slice(2)];
  return null;
}

function reversed(path: Ring): Ring {
  const out: Ring = [];
  for (let i = path.length - 2; i >= 0; i -= 2) out.push(path[i]!, path[i + 1]!);
  return out;
}

/** Writes the point `distance` metres along the chain into `out`. */
function pointAlong({ points, at }: Chain, distance: number, out: [number, number]) {
  let i = 1;
  while (i < at.length - 1 && at[i]! < distance) i++;
  const span = at[i]! - at[i - 1]!;
  const t = span > 0 ? (distance - at[i - 1]!) / span : 0;
  const p = i * 2;
  out[0] = points[p - 2]! + (points[p]! - points[p - 2]!) * t;
  out[1] = points[p - 1]! + (points[p + 1]! - points[p - 1]!) * t;
}

/** Whether two labels come closer than `height`, sampling one against the axis of the other. */
function collide(a: Label, b: Label, height: number): boolean {
  if (Math.hypot(a.x - b.x, a.z - b.z) > (a.width + b.width) / 2 + height) return false;
  const cosA = Math.cos(a.angle);
  const sinA = Math.sin(a.angle);
  const cosB = Math.cos(b.angle);
  const sinB = Math.sin(b.angle);
  const steps = Math.ceil(a.width / height);
  for (let i = 0; i <= steps; i++) {
    const along = (i / steps - 0.5) * a.width;
    const dx = a.x + cosA * along - b.x;
    const dz = a.z + sinA * along - b.z;
    const u = Math.max(-b.width / 2, Math.min(b.width / 2, dx * cosB + dz * sinB));
    if (Math.hypot(dx - u * cosB, dz - u * sinB) < height) return true;
  }
  return false;
}

/** Labels already on the map, filed by square so that a new one is only compared with its neighbours. */
class Occupied {
  private readonly squares = new Map<string, Label[]>();

  constructor(
    private readonly side: number,
    private readonly height: number,
  ) {}

  add(label: Label) {
    this.visit(label, 0, (key) => {
      const square = this.squares.get(key);
      if (square) square.push(label);
      else this.squares.set(key, [label]);
      return false;
    });
  }

  hits(label: Label): boolean {
    return this.visit(
      label,
      this.height,
      (key) => this.squares.get(key)?.some((other) => collide(label, other, this.height)) ?? false,
    );
  }

  private visit({ x, z, angle, width }: Label, margin: number, stop: (key: string) => boolean): boolean {
    const reachX = Math.abs((Math.cos(angle) * width) / 2) + margin;
    const reachZ = Math.abs((Math.sin(angle) * width) / 2) + margin;
    for (let i = Math.floor((x - reachX) / this.side); i <= Math.floor((x + reachX) / this.side); i++)
      for (let j = Math.floor((z - reachZ) / this.side); j <= Math.floor((z + reachZ) / this.side); j++)
        if (stop(`${i} ${j}`)) return true;
    return false;
  }
}

const LINE_HEIGHT = 1.35;
/** From afar the names keep further apart, or they would hide the plan: scale at which it starts, and the most. */
const AIRY = 1;
const MOST_AIR = 2;

/** The legs of a path as nameless labels, so that names can be kept off it. */
function pathLegs(path: Ring): Label[] {
  const legs: Label[] = [];
  for (let i = 2; i < path.length; i += 2) {
    const dx = path[i]! - path[i - 2]!;
    const dz = path[i + 1]! - path[i - 1]!;
    legs.push({
      name: "",
      x: path[i]! - dx / 2,
      z: path[i + 1]! - dz / 2,
      angle: Math.atan2(dz, dx),
      width: Math.hypot(dx, dz),
    });
  }
  return legs;
}

export interface Lettering {
  chains: Chain[];
  landmarks: MapLandmark[];
  /** Pixels per metre, and of the letters, in the same pixels. */
  scale: number;
  fontPx: number;
  /** Text width per pixel of font size. */
  widthOf: (name: string) => number;
  /** Streets under it get their name alongside instead of across. */
  route: Ring | null;
}

/**
 * Names for a given scale. Notable buildings go first, horizontal; streets follow, along the street, only where it is
 * straight and long enough. No two names overlap.
 */
export function placeNames({ chains, landmarks, scale, fontPx, widthOf, route }: Lettering): {
  streets: Label[];
  landmarks: Label[];
} {
  const height = (fontPx * LINE_HEIGHT) / scale;
  const occupied = new Occupied(120 / scale, height * Math.min(MOST_AIR, Math.max(1, AIRY / scale)));
  const buildings: Label[] = [];
  for (const { name, x, z } of landmarks) {
    const label = { name, x, z, angle: 0, width: (widthOf(name) * fontPx) / scale };
    if (occupied.hits(label)) continue;
    occupied.add(label);
    buildings.push(label);
  }
  if (route) for (const leg of pathLegs(route)) occupied.add(leg);

  const placed: Label[] = [];
  const sides = route ? [0, 1.05, -1.05] : [0];
  const start: [number, number] = [0, 0];
  const middle: [number, number] = [0, 0];
  const end: [number, number] = [0, 0];
  for (const chain of chains) {
    const width = (widthOf(chain.name) * fontPx) / scale;
    if (chain.length < width) continue;
    const repeats = Math.max(1, Math.round(chain.length / Math.max(width * 2.6, 380 / scale)));
    const slot = chain.length / repeats;
    for (let k = 0; k < repeats; k++) {
      // Try the middle of the slot first, then either side of it.
      for (const shift of [0, 0.15, -0.15, 0.3, -0.3]) {
        const at = (k + 0.5 + shift) * slot;
        if (at < width / 2 || at > chain.length - width / 2) continue;
        pointAlong(chain, at - width / 2, start);
        pointAlong(chain, at, middle);
        pointAlong(chain, at + width / 2, end);
        const chordX = (start[0] + end[0]) / 2;
        const chordZ = (start[1] + end[1]) / 2;
        if (Math.hypot(middle[0] - chordX, middle[1] - chordZ) > height * 0.4) continue;
        const x = (middle[0] + chordX) / 2;
        const z = (middle[1] + chordZ) / 2;
        let angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
        if (Math.cos(angle) < 0) angle += Math.PI;
        const label = sides
          .map((side) => ({
            name: chain.name,
            x: x - Math.sin(angle) * side * height,
            z: z + Math.cos(angle) * side * height,
            angle,
            width,
          }))
          .find((candidate) => !occupied.hits(candidate));
        if (!label) continue;
        occupied.add(label);
        placed.push(label);
        break;
      }
    }
  }
  return { streets: placed, landmarks: buildings };
}

export interface View {
  /** Map point at the centre of the canvas. */
  x: number;
  z: number;
  /** CSS pixels per metre. */
  scale: number;
}
