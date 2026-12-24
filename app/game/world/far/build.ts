import { CELL, type CellId, HALF, TREE_SPECIES, type Tree, cellAt, cellCentre } from "../../contracts";
import type { Chunked } from "../chunked";
import { boxOf } from "../chunked";
import type { TreeModel } from "../props/models";
import { type Instances, placeCards } from "../props/placement";

/** Start of /world/far.bin: the length of this as Uint32, then this as JSON, then what it points to. */
export interface FarHeader {
  terrain: { offset: number; x0: number; z0: number; step: number; columns: number; rows: number };
  cells: {
    id: CellId;
    positions: number;
    vertices: number;
    indices: number;
    count: number;
    trees: number;
    treeCount: number;
  }[];
}

/** Heights of the whole map and what lies around it, row by row from the north-west corner. */
export interface FarTerrain {
  x0: number;
  z0: number;
  step: number;
  columns: number;
  rows: number;
  heights: Float32Array;
}

export interface Far {
  terrain: FarTerrain;
  /** In map coordinates, a piece per square kilometre. */
  ground: Chunked;
  /** In map coordinates, a piece per cell. */
  buildings: Chunked;
  /** What each piece shows, so that it can be left out where a cell is loaded. */
  groundIds: CellId[];
  buildingIds: CellId[];
  trees: Map<CellId, Instances>;
}

/** Edges hang down this far, metres: the detailed ground next to them is not at exactly the same height. */
const SKIRT = 10;
/** Around the map the far ground gives way to the apron of the loaded cells: metres down at the edge, 20 m out... */
const SUNK = [1.5, 0.8];

export function farHeight({ x0, z0, step, columns, rows, heights }: FarTerrain, x: number, z: number): number {
  const u = Math.min(columns - 1.001, Math.max(0, (x - x0) / step));
  const v = Math.min(rows - 1.001, Math.max(0, (z - z0) / step));
  const i = Math.floor(v) * columns + Math.floor(u);
  const fu = u % 1;
  const fv = v % 1;
  return (
    (heights[i]! * (1 - fu) + heights[i + 1]! * fu) * (1 - fv) +
    (heights[i + columns]! * (1 - fu) + heights[i + columns + 1]! * fu) * fv
  );
}

/** Directions to the squares around one. */
const AROUND = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
] as const;

function buildGround(terrain: FarTerrain, known: ReadonlySet<CellId>): { ground: Chunked; ids: CellId[] } {
  const { x0, z0, step, columns, rows, heights } = terrain;
  const quads = CELL / step;
  const side = quads + 1;
  const across = ((columns - 1) * step) / CELL;
  const down = ((rows - 1) * step) / CELL;
  const tiles = across * down;
  const perTile = side * side + 4 * side;
  const positions = new Float32Array(tiles * perTile * 3);
  const normals = new Int16Array(tiles * perTile * 4);
  const uvs = new Float32Array(tiles * perTile * 2);
  const index = new Uint32Array(tiles * (quads * quads + 4 * quads) * 6);
  const ranges = new Uint32Array(tiles * 2);
  const boxes = new Float32Array(tiles * 6);
  const ids: CellId[] = [];
  const at = (column: number, row: number) =>
    heights[Math.min(rows - 1, Math.max(0, row)) * columns + Math.min(columns - 1, Math.max(0, column))]!;
  let v = 0;
  let q = 0;
  for (let tile = 0; tile < tiles; tile++) {
    const firstColumn = (tile % across) * quads;
    const firstRow = Math.floor(tile / across) * quads;
    const id = cellAt(x0 + firstColumn * step + HALF, z0 + firstRow * step + HALF);
    const first = v;
    const firstIndex = q;
    const middle = cellCentre(id);
    // Only squares next to the map have an edge that sinks.
    const besideMap =
      !known.has(id) && AROUND.some(([dx, dz]) => known.has(cellAt(middle.x + dx * CELL, middle.z + dz * CELL)));
    const put = (column: number, row: number, drop: number) => {
      const x = x0 + column * step;
      const z = z0 + row * step;
      let sunk = 0;
      if (besideMap) {
        // Distance to the closest cell of the map, in steps.
        for (const [dx, dz] of AROUND) {
          SUNK.forEach((depth, k) => {
            const reach = k * step + 0.5;
            if (known.has(cellAt(x + dx * reach, z + dz * reach))) sunk = Math.max(sunk, depth);
          });
        }
      }
      positions[v * 3] = x;
      positions[v * 3 + 1] = at(column, row) - sunk - drop;
      positions[v * 3 + 2] = z;
      const gx = (at(column + 1, row) - at(column - 1, row)) / (2 * step);
      const gz = (at(column, row + 1) - at(column, row - 1)) / (2 * step);
      const scale = 32767 / Math.hypot(gx, gz, 1);
      normals[v * 4] = -gx * scale;
      normals[v * 4 + 1] = scale;
      normals[v * 4 + 2] = -gz * scale;
      uvs[v * 2] = x;
      uvs[v * 2 + 1] = -z;
      return v++;
    };
    for (let r = 0; r <= quads; r++) for (let c = 0; c <= quads; c++) put(firstColumn + c, firstRow + r, 0);
    const quad = (a: number, b: number, c: number, d: number) => {
      index[q++] = a;
      index[q++] = b;
      index[q++] = c;
      index[q++] = a;
      index[q++] = c;
      index[q++] = d;
    };
    for (let r = 0; r < quads; r++) {
      for (let c = 0; c < quads; c++) {
        const a = first + r * side + c;
        quad(a, a + side, a + side + 1, a + 1);
      }
    }
    // North, east, south, west, each from left to right as seen from outside.
    for (const [c0, r0, dc, dr] of [
      [quads, 0, -1, 0],
      [quads, quads, 0, -1],
      [0, quads, 1, 0],
      [0, 0, 0, 1],
    ] as const) {
      for (let k = 0; k <= quads; k++) {
        const c = c0 + dc * k;
        const r = r0 + dr * k;
        const low = put(firstColumn + c, firstRow + r, SKIRT);
        if (k === 0) continue;
        const top = first + r * side + c;
        quad(low - 1, low, top, top - dr * side - dc);
      }
    }
    ranges[tile * 2] = firstIndex;
    ranges[tile * 2 + 1] = q - firstIndex;
    boxes.set(boxOf(positions, index, firstIndex, q), tile * 6);
    ids.push(id);
  }
  return {
    ground: {
      attributes: [
        { name: "position", array: positions, size: 3, normalized: false },
        { name: "normal", array: normals, size: 4, normalized: true },
        { name: "uv", array: uvs, size: 2, normalized: false },
      ],
      index,
      ranges,
      boxes,
    },
    ids,
  };
}

/** Buildings as volumes. Walls get metres along and up as uv, for the windows; on roofs v is below zero. */
function buildVolumes(file: ArrayBuffer, { cells }: FarHeader): Chunked {
  const vertices = cells.reduce((sum, c) => sum + c.vertices, 0);
  const count = cells.reduce((sum, c) => sum + c.count, 0);
  const positions = new Float32Array(vertices * 3);
  const normals = new Int8Array(vertices * 4);
  const uvs = new Float32Array(vertices * 2);
  const colors = new Uint8Array(vertices * 4);
  const index = new Uint32Array(count);
  const ranges = new Uint32Array(cells.length * 2);
  const boxes = new Float32Array(cells.length * 6);
  const sum = new Float32Array(vertices * 3);
  let base = 0;
  let used = 0;
  cells.forEach((cell, k) => {
    const { x, z } = cellCentre(cell.id);
    const shorts = new Int16Array(file, cell.positions, cell.vertices * 6);
    const bytes = new Uint8Array(file, cell.positions, cell.vertices * 12);
    for (let i = 0; i < cell.vertices; i++) {
      const v = base + i;
      positions[v * 3] = shorts[i * 6]! * 0.05 + x;
      positions[v * 3 + 1] = shorts[i * 6 + 1]! * 0.05;
      positions[v * 3 + 2] = shorts[i * 6 + 2]! * 0.05 + z;
      for (let c = 0; c < 3; c++) colors[v * 4 + c] = bytes[i * 12 + 8 + c]!;
    }
    const indices = new Uint32Array(file, cell.indices, cell.count);
    const first = used;
    for (let i = 0; i < cell.count; i++) index[used++] = indices[i]! + base;
    for (let i = first; i < used; i += 3) {
      const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3];
      const ux = positions[b]! - positions[a]!;
      const uy = positions[b + 1]! - positions[a + 1]!;
      const uz = positions[b + 2]! - positions[a + 2]!;
      const wx = positions[c]! - positions[a]!;
      const wy = positions[c + 1]! - positions[a + 1]!;
      const wz = positions[c + 2]! - positions[a + 2]!;
      for (const p of [a, b, c]) {
        sum[p]! += uy * wz - uz * wy;
        sum[p + 1]! += uz * wx - ux * wz;
        sum[p + 2]! += ux * wy - uy * wx;
      }
    }
    let foot = Infinity;
    let wall = -2;
    for (let i = 0; i < cell.vertices; i++) {
      const v = base + i;
      const length = Math.hypot(sum[v * 3]!, sum[v * 3 + 1]!, sum[v * 3 + 2]!) || 1;
      const nx = sum[v * 3]! / length;
      const nz = sum[v * 3 + 2]! / length;
      normals[v * 4] = nx * 127;
      normals[v * 4 + 1] = (sum[v * 3 + 1]! / length) * 127;
      normals[v * 4 + 2] = nz * 127;
      const own = shorts[i * 6 + 3]!;
      if (own < 0) {
        uvs[v * 2 + 1] = -1;
        wall = -2;
        continue;
      }
      if (own !== wall) {
        wall = own;
        foot = Infinity;
        for (let j = i; j < cell.vertices && shorts[j * 6 + 3] === own; j++)
          foot = Math.min(foot, positions[(base + j) * 3 + 1]!);
      }
      uvs[v * 2] = positions[v * 3]! * nz - positions[v * 3 + 2]! * nx;
      uvs[v * 2 + 1] = positions[v * 3 + 1]! - foot;
    }
    ranges[k * 2] = first;
    ranges[k * 2 + 1] = used - first;
    boxes.set(boxOf(positions, index, first, used), k * 6);
    base += cell.vertices;
  });
  return {
    attributes: [
      { name: "position", array: positions, size: 3, normalized: false },
      { name: "normal", array: normals, size: 4, normalized: true },
      { name: "uv", array: uvs, size: 2, normalized: false },
      { name: "aColor", array: colors, size: 4, normalized: true },
    ],
    index,
    ranges,
    boxes,
  };
}

export function buildFar(file: ArrayBuffer, known: ReadonlySet<CellId>, models: readonly TreeModel[]): Far {
  const length = new DataView(file).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, length))) as FarHeader;
  const { offset, ...frame } = header.terrain;
  const terrain: FarTerrain = { ...frame, heights: new Float32Array(file, offset, frame.columns * frame.rows).slice() };
  const { ground, ids } = buildGround(terrain, known);
  const trees = new Map<CellId, Instances>();
  for (const cell of header.cells) {
    const data = new DataView(file, cell.trees, cell.treeCount * 16);
    const { x, z } = cellCentre(cell.id);
    const list = Array.from({ length: cell.treeCount }, (_, i): Tree => {
      const at = i * 16;
      return {
        x: data.getInt32(at, true) / 100,
        z: data.getInt32(at + 4, true) / 100,
        height: data.getUint16(at + 8, true) / 100,
        crown: data.getUint16(at + 10, true) / 100,
        species: TREE_SPECIES[data.getUint8(at + 12)]!,
      };
    });
    trees.set(
      cell.id,
      placeCards(
        list,
        list.map((tree) => farHeight(terrain, tree.x + x, tree.z + z)),
        models,
        x,
        z,
      ),
    );
  }
  return {
    terrain,
    ground,
    buildings: buildVolumes(file, header),
    groundIds: ids,
    buildingIds: header.cells.map(({ id }) => id),
    trees,
  };
}
