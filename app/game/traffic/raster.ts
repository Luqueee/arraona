import { CAR, CELL, type CellId, cellAt, cellCentre, HALF, type Ring, type WorldData } from "../contracts";

/** Even-odd scanline fill at the raster points of a cell. */
function fill(rings: Ring[], res: number, paint: (index: number) => void) {
  const size = CELL / res;
  const pointAfter = (z: number) => Math.min(size, Math.max(0, Math.ceil((z + HALF) / res - 0.5)));
  let top = size;
  let bottom = 0;
  for (const r of rings)
    for (let i = 1; i < r.length; i += 2) {
      const row = pointAfter(r[i]!);
      if (row < top) top = row;
      if (row > bottom) bottom = row;
    }
  if (top >= bottom) return;
  const crossings: number[][] = Array.from({ length: bottom - top }, () => []);
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const zi = r[i + 1]!;
      const zj = r[j + 1]!;
      const slope = (r[j]! - r[i]!) / (zj - zi);
      const last = pointAfter(Math.max(zi, zj));
      for (let row = pointAfter(Math.min(zi, zj)); row < last; row++)
        crossings[row - top]!.push(r[i]! + slope * ((row + 0.5) * res - HALF - zi));
    }
  crossings.forEach((xs, k) => {
    xs.sort((a, b) => a - b);
    const row = (top + k) * size;
    for (let c = 0; c + 1 < xs.length; c += 2) {
      const end = pointAfter(xs[c + 1]!);
      for (let i = pointAfter(xs[c]!); i < end; i++) paint(row + i);
    }
  });
}

/** Rasters of the cells, asked in map coordinates. Most questions in a row are about the same cell. */
class CellRasters {
  /** North-west corner of the cell asked last. */
  protected west = Infinity;
  protected north = Infinity;
  /** Undefined where there is no cell. */
  protected raster: Uint8Array | undefined;

  constructor(private readonly rasterOf: (id: CellId) => Uint8Array | undefined) {}

  /** To be called when the set of cells changes. */
  forget() {
    this.west = this.north = Infinity;
    this.raster = undefined;
  }

  protected seek(x: number, z: number) {
    const dx = x - this.west;
    const dz = z - this.north;
    if (dx >= 0 && dx < CELL && dz >= 0 && dz < CELL) return;
    const id = cellAt(x, z);
    const centre = cellCentre(id);
    this.west = centre.x - HALF;
    this.north = centre.z - HALF;
    this.raster = this.rasterOf(id);
  }
}

const ROAD_RES = 0.25;
const ROAD_SIZE = CELL / ROAD_RES;

export const Road = { Off: 0, Free: 1, Bay: 2 } as const;

/** Carriageway of a cell, two bits per point, with the kerbside bays marked apart because parked cars stand there. */
export function paintRoad(streets: WorldData["streets"]): Uint8Array<ArrayBuffer> {
  const cells = new Uint8Array((ROAD_SIZE * ROAD_SIZE) / 4);
  for (const s of streets.surfaces)
    if (s.kind === "road") fill([s.ring, ...s.holes], ROAD_RES, (i) => (cells[i >> 2]! |= Road.Free << ((i & 3) * 2)));
  // A bridge carries its road over whatever lies below.
  for (const { path, width } of streets.decks ?? [])
    for (let i = 3; i < path.length; i += 3) {
      const [ax, az, bx, bz] = [path[i - 3]!, path[i - 1]!, path[i]!, path[i + 2]!];
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const [ux, uz] = [((bx - ax) / l) * (width / 2), ((bz - az) / l) * (width / 2)];
      // Half a metre longer at both ends, which closes the outside of a bend.
      const [ex, ez] = [ux / width, uz / width];
      const quad = [ax - uz - ex, az + ux - ez, bx - uz + ex, bz + ux + ez, bx + uz + ex, bz - ux + ez, ax + uz - ex, az - ux - ez];
      fill([quad], ROAD_RES, (i) => (cells[i >> 2]! |= Road.Free << ((i & 3) * 2)));
    }
  const l = CAR.length / 2 + 0.2;
  const w = CAR.width / 2 + 0.1;
  for (const { x, z, heading } of streets.parking) {
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    const corner = (a: number, b: number) => [x + fx * a - fz * b, z + fz * a + fx * b];
    fill([[...corner(l, w), ...corner(-l, w), ...corner(-l, -w), ...corner(l, -w)]], ROAD_RES, (i) => {
      const shift = (i & 3) * 2;
      const byte = cells[i >> 2]!;
      if ((byte >> shift) & 3) cells[i >> 2] = (byte & ~(3 << shift)) | (Road.Bay << shift);
    });
  }
  return cells;
}

export class RoadMask extends CellRasters {
  /** Where there is no cell there is only open ground, so it counts as free road. */
  at(x: number, z: number): number {
    this.seek(x, z);
    if (!this.raster) return Road.Free;
    const i = Math.floor((z - this.north) / ROAD_RES) * ROAD_SIZE + Math.floor((x - this.west) / ROAD_RES);
    return (this.raster[i >> 2]! >> ((i & 3) * 2)) & 3;
  }
}

/** Lower buildings do not hide a car from the chase camera. */
const OPAQUE = 3;

/** One-metre points of the buildings that block the view. */
export function paintSight(buildings: WorldData["buildings"]): Uint8Array<ArrayBuffer> {
  const cells = new Uint8Array(CELL * CELL);
  for (const p of buildings.parts) {
    if (p.y1 - p.y0 <= OPAQUE) continue;
    const rings = [p.ring, ...p.holes];
    for (const passage of p.passages ?? []) rings.push(passage.ring, ...passage.holes);
    fill(rings, 1, (i) => (cells[i] = 1));
  }
  return cells;
}

export class SightMask extends CellRasters {
  clear(ax: number, az: number, bx: number, bz: number): boolean {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az));
    const dx = (bx - ax) / steps;
    const dz = (bz - az) / steps;
    let west = this.west;
    let north = this.north;
    let raster = this.raster;
    // The first metres belong to the camera itself, which may brush a wall.
    for (let i = 3; i < steps; i++) {
      const x = ax + dx * i;
      const z = az + dz * i;
      if (x < west || x >= west + CELL || z < north || z >= north + CELL) {
        this.seek(x, z);
        west = this.west;
        north = this.north;
        raster = this.raster;
      }
      if (raster && raster[Math.floor(z - north) * CELL + Math.floor(x - west)]) return false;
    }
    return true;
  }
}
