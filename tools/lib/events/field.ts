import { CAR, type Placed, type Ring, type StreetsFile } from "../../../app/game/contracts";

const STEP = 0.2;
/** Side of a tile, and how far its raster reaches past it: no distance larger than that is known. */
const TILE = 100;
const MARGIN = 14;
const SIZE = Math.round((TILE + 2 * MARGIN) / STEP);
/** Distances are kept in millimetres. */
const MM = 1000;

/** Signed distance to the edge of an area, positive inside, on a 0.2 m raster made tile by tile where it is asked for. */
export class Field {
  private readonly tiles = new Map<string, Int16Array>();

  constructor(
    private readonly polygons: { ring: Ring; holes: Ring[] }[],
    private readonly cutouts: Ring[] = [],
  ) {}

  private tile(column: number, row: number): Int16Array {
    const key = `${column},${row}`;
    const known = this.tiles.get(key);
    if (known) return known;
    const [x0, z0] = [column * TILE - MARGIN, row * TILE - MARGIN];
    const inside = new Uint8Array(SIZE * SIZE);
    for (const p of this.polygons) paint(inside, [p.ring, ...p.holes], 1, x0, z0);
    for (const ring of this.cutouts) paint(inside, [ring], 0, x0, z0);
    const out = squaredDistance(inside, 0);
    const into = squaredDistance(inside, 1);
    const values = new Int16Array(SIZE * SIZE);
    for (let i = 0; i < values.length; i++) {
      // Cell centres are half a cell away from the border between an inner and an outer cell.
      const d = Math.min(MARGIN, Math.sqrt(inside[i] ? out[i]! : into[i]!) * STEP - STEP / 2);
      values[i] = Math.round((inside[i] ? d : -d) * MM);
    }
    this.tiles.set(key, values);
    return values;
  }

  at(x: number, z: number): number {
    const [column, row] = [Math.floor(x / TILE), Math.floor(z / TILE)];
    const t = this.tile(column, row);
    const fx = (x - column * TILE + MARGIN) / STEP - 0.5;
    const fz = (z - row * TILE + MARGIN) / STEP - 0.5;
    const c = Math.floor(fx);
    const r = Math.floor(fz);
    const u = fx - c;
    const v = fz - r;
    const i = r * SIZE + c;
    return ((t[i]! * (1 - u) + t[i + 1]! * u) * (1 - v) + (t[i + SIZE]! * (1 - u) + t[i + SIZE + 1]! * u) * v) / MM;
  }

  /** Distance from an inside point to the edge along a unit direction, at most `limit`. */
  reach(x: number, z: number, dx: number, dz: number, limit: number): number {
    for (let d = 0; d < limit;) {
      const gap = this.at(x + dx * d, z + dz * d);
      if (gap <= 0.02) return d;
      d += Math.max(0.05, gap * 0.9);
    }
    return limit;
  }
}

/** Even-odd fill of the cells whose centre is inside. The raster begins at x0, z0. */
function paint(cells: Uint8Array, rings: Ring[], value: number, x0: number, z0: number) {
  const crossings = new Map<number, number[]>();
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const [ax, az, bx, bz] = [r[j]!, r[j + 1]!, r[i]!, r[i + 1]!];
      const from = Math.max(0, Math.ceil((Math.min(az, bz) - z0) / STEP - 0.5));
      const to = Math.min(SIZE, Math.ceil((Math.max(az, bz) - z0) / STEP - 0.5));
      for (let row = from; row < to; row++) {
        const x = ax + ((bx - ax) * ((row + 0.5) * STEP + z0 - az)) / (bz - az);
        const list = crossings.get(row);
        if (list) list.push(x);
        else crossings.set(row, [x]);
      }
    }
  for (const [row, xs] of crossings) {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k]! - x0) / STEP - 0.5));
      const to = Math.min(SIZE, Math.ceil((xs[k + 1]! - x0) / STEP - 0.5));
      if (to > from) cells.fill(value, row * SIZE + from, row * SIZE + to);
    }
  }
}

/** Exact squared distance, in cells, from every cell to the nearest one holding `target` (Felzenszwalb-Huttenlocher). */
function squaredDistance(cells: Uint8Array, target: number): Float32Array {
  let grid = new Float32Array(cells.length);
  for (let i = 0; i < cells.length; i++) grid[i] = cells[i] === target ? 0 : 1e9;
  const line = new Float64Array(SIZE);
  const hull = new Int32Array(SIZE);
  const bound = new Float64Array(SIZE + 1);
  // Rows, transpose, rows, transpose: walking down columns of a raster this size is all cache misses.
  for (let pass = 0; pass < 2; pass++) {
    for (let base = 0; base < grid.length; base += SIZE) {
      for (let i = 0; i < SIZE; i++) line[i] = grid[base + i]!;
      let k = 0;
      hull[0] = 0;
      bound[0] = -Infinity;
      bound[1] = Infinity;
      for (let q = 1; q < SIZE; q++) {
        let s = 0;
        for (;;) {
          const h = hull[k]!;
          s = (line[q]! + q * q - line[h]! - h * h) / (2 * (q - h));
          if (s > bound[k]!) break;
          k--;
        }
        hull[++k] = q;
        bound[k] = s;
        bound[k + 1] = Infinity;
      }
      k = 0;
      for (let q = 0; q < SIZE; q++) {
        while (bound[k + 1]! < q) k++;
        const h = hull[k]!;
        grid[base + q] = (q - h) * (q - h) + line[h]!;
      }
    }
    grid = transpose(grid);
  }
  return grid;
}

function transpose(grid: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const out = new Float32Array(grid.length);
  const BLOCK = 32;
  for (let r0 = 0; r0 < SIZE; r0 += BLOCK)
    for (let c0 = 0; c0 < SIZE; c0 += BLOCK)
      for (let r = r0; r < Math.min(SIZE, r0 + BLOCK); r++)
        for (let c = c0; c < Math.min(SIZE, c0 + BLOCK); c++) out[c * SIZE + r] = grid[r * SIZE + c]!;
  return out;
}

/** Corners of a rectangle centred at `p` and aligned with its heading. */
export function rectangle(p: Placed, length: number, width: number): Ring {
  const fx = (-Math.sin(p.heading) * length) / 2;
  const fz = (-Math.cos(p.heading) * length) / 2;
  const rx = (Math.cos(p.heading) * width) / 2;
  const rz = (-Math.sin(p.heading) * width) / 2;
  return [
    p.x + fx + rx,
    p.z + fz + rz,
    p.x + fx - rx,
    p.z + fz - rz,
    p.x - fx - rx,
    p.z - fz - rz,
    p.x - fx + rx,
    p.z - fz + rz,
  ];
}

export interface RoadFields {
  /** Kerb to kerb. */
  road: Field;
  /** The same with a parked car in every kerbside bay. */
  free: Field;
}

export function roadFields(streets: StreetsFile): RoadFields {
  const polygons = streets.surfaces.filter((s) => s.kind === "road");
  const bays = streets.parking.map((p) => rectangle(p, CAR.length, CAR.width));
  return { road: new Field(polygons), free: new Field(polygons, bays) };
}
