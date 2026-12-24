import { Euler, Quaternion, ShapeUtils, Vector2 } from "three";
import { CAR, HALF } from "../../contracts";
import type { BuildingPart, CellId, Placed, PropType, Ring, WorldData } from "../../contracts";
import { passagePlan } from "../../world/buildings/passages";
import { chooseStart, fillBays } from "../spawn";
import type { ParkedCar } from "../spawn";
import { packStreets } from "../streetIndex";
import type { Streets } from "../streetIndex";
import { rasterSurfaces } from "../surfaceMap";

/*
 * Everything the physics needs of a cell, worked out ahead of time as plain data so that a worker can do it. All of it
 * is in the cell's own coordinates.
 */

/** Colliders are switched on and off in squares of this side, metres. Small enough to cook one within a frame. */
export const TILE = 62.5;
const PER_SIDE = (2 * HALF) / TILE;

export interface Mesh {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface Tile {
  /** Ground and buildings, and null where there are none. */
  ground: Mesh | null;
  walls: Mesh | null;
  /** Street furniture, trunks and parked cars, SHAPE_SIZE numbers each. */
  shapes: Float32Array;
  /** What it covers: x from and to, z from and to. Buildings reach over the edge of the square. */
  bounds: readonly [x0: number, x1: number, z0: number, z1: number];
}

/**
 * One simple collider: kind, centre, half sizes (a cylinder uses x as its radius), rotation, and what it belongs to: the
 * number of a prop or, for `parked`, that of a parked car.
 */
export const SHAPE_SIZE = 12;
export const SHAPE = { box: 0, cylinder: 1, parked: 2 } as const;

export const PROP_KINDS = [
  "tree",
  "lamp_wall",
  "lamp_post",
  "bench",
  "bin",
  "bollard",
  "container",
  "signal",
  "sign",
  "bus_shelter",
  "planter",
  "fountain",
  "hydrant",
  "manhole",
  "terrace_set",
  "sign_wall",
  "bus_pole",
] as const satisfies readonly ("tree" | PropType)[];

/** Numbers per prop in `CellPhysics.props.places`. */
export const PLACE_SIZE = 6;

export interface CellPhysics {
  tiles: Tile[];
  /** Everything on the street, by number: first the trees and then the items, as in props.json. */
  props: {
    /** Index into PROP_KINDS. */
    kinds: Uint8Array;
    /** x, y, z, heading, and for trees their height and the width of the crown. */
    places: Float32Array;
    variants: Uint8Array;
  };
  /** Ground material on a half-metre raster. */
  surfaces: Uint8Array;
  streets: Streets;
  parked: ParkedCar[];
  /** Where the game begins. Only the centre has one. */
  start: Placed | null;
  /** Nothing in the cell lies below this. */
  lowest: number;
}

/** Only what is used, so that the worker may drop the rest. */
type CityData = Pick<WorldData, "buildings" | "streets" | "props">;

const START_CELL: CellId = "0_0";

const FOUNDATION = 3;

function pushRingWalls(ring: Ring, y0: number, y1: number, positions: number[], indices: number[]) {
  const base = positions.length / 3;
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    positions.push(ring[2 * i]!, y0, ring[2 * i + 1]!, ring[2 * i]!, y1, ring[2 * i + 1]!);
  }
  for (let i = 0; i < n; i++) {
    const a = base + 2 * i;
    const b = base + 2 * ((i + 1) % n);
    indices.push(a, b, b + 1, a, b + 1, a + 1);
  }
}

const toPoints = (ring: Ring) => {
  const points: Vector2[] = [];
  for (let i = 0; i < ring.length; i += 2) points.push(new Vector2(ring[i]!, ring[i + 1]!));
  return points;
};

/** Closes the prism so that nothing, the camera included, can drop inside from above. */
function pushRoof(part: BuildingPart, positions: number[], indices: number[]) {
  const contour = toPoints(part.ring);
  const holes = part.holes.map(toPoints);
  const points = [contour, ...holes].flat();
  const base = positions.length / 3;
  for (const p of points) positions.push(p.x, part.y1, p.y);
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes) as [number, number, number][]) {
    const pa = points[a]!;
    const pb = points[b]!;
    const pc = points[c]!;
    const facesUp = (pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) > 0;
    if (facesUp) indices.push(base + a, base + b, base + c);
    else indices.push(base + a, base + c, base + b);
  }
}

interface PropShape {
  kind: "cylinder" | "box";
  /** Full size; cylinders use x as their diameter. */
  x: number;
  y: number;
  z: number;
  /** Centre in the model's own frame, on the ground. */
  atX: number;
  atZ: number;
}

const pole = (diameter: number, height: number): PropShape[] => [
  { kind: "cylinder", x: diameter, y: height, z: diameter, atX: 0, atZ: 0 },
];
const box = (x: number, y: number, z: number, atX = 0, atZ = 0): PropShape => ({ kind: "box", x, y, z, atX, atZ });

/** Matches the models in props_furniture.glb. Empty: nothing to bump into. */
const PROP_SHAPES: Record<PropType, PropShape[]> = {
  lamp_wall: [],
  sign_wall: [],
  manhole: [],
  lamp_post: pole(0.2, 5),
  signal: pole(0.18, 3.4),
  sign: pole(0.08, 2.9),
  bus_pole: pole(0.12, 2.8),
  bollard: pole(0.17, 0.94),
  bin: pole(0.45, 1),
  hydrant: pole(0.34, 0.88),
  fountain: [box(0.6, 1.2, 0.8, 0, -0.24)],
  planter: [box(1.1, 0.7, 1.05)],
  bench: [box(1.8, 0.45, 0.55, 0, 0.03)],
  container: [box(1.84, 1.6, 1.25)],
  // Back wall, the two ends and the seat; the front stays open.
  bus_shelter: [
    box(3.7, 2.4, 0.08, 0, 0.625),
    box(0.1, 2.4, 1.2, -1.8),
    box(0.13, 2.4, 1.2, 1.8),
    box(1.7, 0.48, 0.32, -0.45, 0.35),
  ],
  terrace_set: pole(1.2, 0.76),
};

const tileOf = (v: number) => Math.min(PER_SIDE - 1, Math.max(0, Math.floor((v + HALF) / TILE)));

/** Cuts a mesh into one per tile, each triangle to the tile that `place` says. */
function* split({ positions, indices }: Mesh, place: (triangle: number) => number): Generator<void, (Mesh | null)[]> {
  const count = PER_SIDE * PER_SIDE;
  const triangles = indices.length / 3;
  const owner = new Uint8Array(triangles);
  const sizes = new Uint32Array(count + 1);
  for (let t = 0; t < triangles; t++) {
    owner[t] = place(t);
    sizes[owner[t]! + 1]!++;
  }
  yield;
  for (let i = 0; i < count; i++) sizes[i + 1]! += sizes[i]!;
  const order = new Uint32Array(triangles);
  const next = sizes.slice();
  for (let t = 0; t < triangles; t++) order[next[owner[t]!]!++] = t;
  yield;
  // Which vertex of the tile at hand each vertex of the whole has become.
  const renamed = new Uint32Array(positions.length / 3);
  const seenIn = new Uint16Array(positions.length / 3);
  const out: (Mesh | null)[] = [];
  for (let i = 0; i < count; i++) {
    const from = sizes[i]!;
    const to = sizes[i + 1]!;
    if (from === to) {
      out.push(null);
      continue;
    }
    const own = new Uint32Array((to - from) * 3);
    const points = new Float32Array((to - from) * 9);
    let vertices = 0;
    let used = 0;
    for (let k = from; k < to; k++) {
      const t = order[k]! * 3;
      for (let corner = 0; corner < 3; corner++) {
        const v = indices[t + corner]!;
        if (seenIn[v] !== i + 1) {
          seenIn[v] = i + 1;
          renamed[v] = vertices;
          for (let axis = 0; axis < 3; axis++) points[vertices * 3 + axis] = positions[v * 3 + axis]!;
          vertices++;
        }
        own[used++] = renamed[v]!;
      }
    }
    out.push({ positions: points.slice(0, vertices * 3), indices: own });
    if ((i & 15) === 15) yield;
  }
  return out;
}

function* wallTiles(parts: BuildingPart[]): Generator<void, (Mesh | null)[]> {
  const lists = Array.from({ length: PER_SIDE * PER_SIDE }, () => ({
    positions: [] as number[],
    indices: [] as number[],
  }));
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    let x = 0;
    let z = 0;
    for (let k = 0; k < part.ring.length; k += 2) {
      x += part.ring[k]!;
      z += part.ring[k + 1]!;
    }
    const corners = part.ring.length / 2;
    // A building stays in one piece, whatever it reaches over.
    const { positions, indices } = lists[tileOf(z / corners) * PER_SIDE + tileOf(x / corners)]!;
    const foundation = part.y0 - FOUNDATION;
    if (part.passages?.length) {
      const plan = passagePlan(part);
      const wall = (ax: number, az: number, bx: number, bz: number, bottom: number, top: number) => {
        if (bottom >= top) return;
        const i = positions.length / 3;
        positions.push(ax, bottom, az, ax, top, az, bx, bottom, bz, bx, top, bz);
        indices.push(i, i + 2, i + 3, i, i + 3, i + 1);
      };
      for (const { ax, az, bx, bz, opening } of [...plan.edges, ...plan.holes]) {
        wall(ax, az, bx, bz, opening ?? foundation, part.y1);
      }
      for (const { ax, az, bx, bz, top } of plan.liners) wall(ax, az, bx, bz, foundation, top);
      for (const face of plan.ceilings) {
        const i = positions.length / 3;
        positions.push(...face);
        indices.push(i, i + 1, i + 2);
      }
    } else {
      pushRingWalls(part.ring, foundation, part.y1, positions, indices);
      for (const hole of part.holes) pushRingWalls(hole, foundation, part.y1, positions, indices);
    }
    pushRoof(part, positions, indices);
    if ((i & 255) === 255) yield;
  }
  return lists.map(({ positions, indices }) =>
    indices.length === 0 ? null : { positions: new Float32Array(positions), indices: new Uint32Array(indices) },
  );
}

type Heights = (x: number, z: number) => number;

function listProps({ props: { trees, items } }: CityData, groundHeight: Heights): CellPhysics["props"] {
  const count = trees.length + items.length;
  const kinds = new Uint8Array(count);
  const variants = new Uint8Array(count);
  const places = new Float32Array(count * PLACE_SIZE);
  // Zero is "tree".
  trees.forEach(({ x, z, height, crown }, i) =>
    places.set([x, groundHeight(x, z), z, 0, height, crown], i * PLACE_SIZE),
  );
  items.forEach(({ x, z, heading, type, variant }, k) => {
    const i = trees.length + k;
    kinds[i] = PROP_KINDS.indexOf(type);
    variants[i] = variant;
    places.set([x, groundHeight(x, z), z, heading], i * PLACE_SIZE);
  });
  return { kinds, places, variants };
}

function shapeTiles({ props }: CityData, parked: ParkedCar[], groundHeight: Heights): number[][] {
  const lists: number[][] = Array.from({ length: PER_SIDE * PER_SIDE }, () => []);
  const at = (x: number, z: number) => lists[tileOf(z) * PER_SIDE + tileOf(x)]!;
  props.trees.forEach(({ x, z, height }, i) => {
    const radius = Math.min(0.32, Math.max(0.09, height * 0.018));
    at(x, z).push(SHAPE.cylinder, x, groundHeight(x, z) + 1.7, z, radius, 2, radius, 0, 0, 0, 1, i);
  });
  props.items.forEach((item, i) => {
    const shapes = PROP_SHAPES[item.type];
    if (shapes.length === 0) return;
    const y = groundHeight(item.x, item.z);
    const cos = Math.cos(item.heading);
    const sin = Math.sin(item.heading);
    for (const shape of shapes) {
      at(item.x, item.z).push(
        SHAPE[shape.kind],
        item.x + cos * shape.atX + sin * shape.atZ,
        y + shape.y / 2,
        item.z - sin * shape.atX + cos * shape.atZ,
        shape.x / 2,
        shape.y / 2,
        shape.z / 2,
        0,
        Math.sin(item.heading / 2),
        0,
        Math.cos(item.heading / 2),
        props.trees.length + i,
      );
    }
  });
  const turn = new Quaternion();
  const angles = new Euler();
  parked.forEach(({ x, y, z, pitch, heading, roll }, i) => {
    turn.setFromEuler(angles.set(pitch, heading, roll, "YXZ"));
    at(x, z).push(
      SHAPE.parked,
      x,
      y + CAR.height / 2 + 0.06,
      z,
      CAR.width / 2 - 0.12,
      CAR.height / 2 - 0.2,
      CAR.length / 2 - 0.12,
      turn.x,
      turn.y,
      turn.z,
      turn.w,
      i,
    );
  });
  return lists;
}

function boundsOf(meshes: (Mesh | null)[], column: number, row: number): Tile["bounds"] {
  let x0 = column * TILE - HALF;
  let z0 = row * TILE - HALF;
  let x1 = x0 + TILE;
  let z1 = z0 + TILE;
  for (const mesh of meshes) {
    if (!mesh) continue;
    const { positions } = mesh;
    for (let i = 0; i < positions.length; i += 3) {
      x0 = Math.min(x0, positions[i]!);
      x1 = Math.max(x1, positions[i]!);
      z0 = Math.min(z0, positions[i + 2]!);
      z1 = Math.max(z1, positions[i + 2]!);
    }
  }
  return [x0, x1, z0, z1];
}

/**
 * @param collision triangles of the ground, kerbs included.
 * @param groundHeight of this cell, in its own coordinates.
 */
export function* prepareCellPhysics(
  id: CellId,
  data: CityData,
  collision: Mesh,
  groundHeight: Heights,
): Generator<void, CellPhysics> {
  const start = id === START_CELL ? chooseStart(data) : null;
  const parked = fillBays(data, start, groundHeight);
  yield;
  const { positions, indices } = collision;
  const middle = (t: number, axis: 0 | 2) =>
    (positions[indices[t * 3]! * 3 + axis]! +
      positions[indices[t * 3 + 1]! * 3 + axis]! +
      positions[indices[t * 3 + 2]! * 3 + axis]!) /
    3;
  const ground = yield* split(collision, (t) => tileOf(middle(t, 2)) * PER_SIDE + tileOf(middle(t, 0)));
  const walls = yield* wallTiles(data.buildings.parts);
  const shapes = shapeTiles(data, parked, groundHeight);
  yield;
  const tiles = shapes.map((list, i): Tile => {
    const meshes = [ground[i]!, walls[i]!];
    const bounds = boundsOf(meshes, i % PER_SIDE, Math.floor(i / PER_SIDE));
    return { ground: ground[i]!, walls: walls[i]!, shapes: new Float32Array(list), bounds };
  });
  yield;
  let lowest = Infinity;
  for (let i = 1; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i]!);
  return {
    tiles,
    props: listProps(data, groundHeight),
    surfaces: rasterSurfaces(data.streets.surfaces, data.streets.decks),
    streets: packStreets(data.streets.ways, data.streets.decks),
    parked,
    start,
    lowest,
  };
}
