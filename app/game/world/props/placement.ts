import { Color, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from "three";
import {
  CHUNKS,
  type PropType,
  type Ring,
  SIGN_VARIANT,
  type Tree,
  type WorldData,
  chunkIndex,
  sampleTerrain,
} from "../../contracts";
import { platesOf } from "../../signs/plates";
import type { Steps } from "../ground/slices";
import type { PropModels, TreeModel } from "./models";
import { inShape, ShapeIndex, type Shape } from "./plane2d";

/** Copies of one model in one cell, in map coordinates and grouped by chunk. Plain data, so that a worker can make it. */
export interface Instances {
  /** Column-major 4x4 per instance. */
  matrices: Float32Array;
  /** Per instance: phase (0-1, or the lit lamp on signals), variant. */
  state: Float32Array;
  tints: Float32Array;
  /** Bounding radius around the point half way up. */
  radius: Float32Array;
  height: Float32Array;
  /** Which one of the cell it is, trees first and then items; ANONYMOUS for what cannot break. */
  props: Uint16Array;
  count: number;
  /** Per chunk with anything in it: x, y, z and radius of a sphere around it, first instance and the one after its last. */
  chunks: Float32Array;
}

export const ANONYMOUS = 0xffff;

/** By name: "tree:" and a model, "cards", "pit", or a kind of furniture. */
export type CellProps = Map<string, Instances>;

const CONTAINERS = ["#1d4f8c", "#d9a514", "#2c6b3c", "#5d6467"].map((c) => new Color(c));
const CANOPIES = ["#e6dcc6", "#8f2f2a", "#2f5145", "#d8d4cb"].map((c) => new Color(c));

const PIT_HALF = 0.55;
const PIT_SIZES = [1, 0.8, 0.62] as const;
const CORNERS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
] as const;

const hash = (x: number, z: number, salt: number) => {
  const h = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return h - Math.floor(h);
};

interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  phase: number;
  variant: number;
  tint: Color;
  radius: number;
  height: number;
  prop?: number;
  /** Follow the slope of the ground instead of standing upright. */
  tilt?: Quaternion;
}

/** Numbers per chunk in `Instances.chunks`. */
export const CHUNK_SIZE = 6;

const matrix = new Matrix4();
const euler = new Euler();
const rotation = new Quaternion();
const position = new Vector3();
const scale = new Vector3();

/** (x, z) is the middle of the cell. */
function toInstances(list: readonly Placement[], x: number, z: number): Instances {
  const out: Instances = {
    matrices: new Float32Array(list.length * 16),
    state: new Float32Array(list.length * 2),
    tints: new Float32Array(list.length * 3),
    radius: new Float32Array(list.length),
    height: new Float32Array(list.length),
    props: new Uint16Array(list.length),
    count: list.length,
    chunks: new Float32Array(),
  };
  const members: (Placement[] | undefined)[] = new Array(CHUNKS * CHUNKS);
  for (const p of list) {
    const index = chunkIndex(p.x, p.z);
    const group = members[index];
    if (group) group.push(p);
    else members[index] = [p];
  }
  const chunks: number[] = [];
  const low = new Vector3();
  const high = new Vector3();
  const centre = new Vector3();
  let i = 0;
  for (const group of members) {
    if (!group) continue;
    low.set(Infinity, Infinity, Infinity);
    high.set(-Infinity, -Infinity, -Infinity);
    const first = i;
    for (const p of group) {
      rotation.setFromEuler(euler.set(0, p.yaw, 0));
      if (p.tilt) rotation.premultiply(p.tilt);
      position.set(p.x + x, p.y, p.z + z);
      matrix.compose(position, rotation, scale.set(p.sx, p.sy, p.sx)).toArray(out.matrices, i * 16);
      out.state[i * 2] = p.phase;
      out.state[i * 2 + 1] = p.variant;
      p.tint.toArray(out.tints, i * 3);
      out.radius[i] = p.radius;
      out.height[i] = p.height;
      out.props[i] = p.prop ?? ANONYMOUS;
      i++;
      position.y += p.height / 2;
      low.min(scale.copy(position).subScalar(p.radius));
      high.max(scale.copy(position).addScalar(p.radius));
    }
    centre.copy(low).add(high).multiplyScalar(0.5);
    chunks.push(centre.x, centre.y, centre.z, centre.distanceTo(high), first, i);
  }
  out.chunks = Float32Array.from(chunks);
  return out;
}

/** Direction of the closest edge of a ring, so pits line up with the kerb. */
function edgeHeading(ring: Ring, x: number, z: number): number {
  let best = Infinity;
  let heading = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ex = ring[i]! - ring[j]!;
    const ez = ring[i + 1]! - ring[j + 1]!;
    const length2 = ex * ex + ez * ez;
    // Vectorised curves are full of slivers that point anywhere.
    if (length2 < 0.25) continue;
    const t = MathUtils.clamp(((x - ring[j]!) * ex + (z - ring[j + 1]!) * ez) / length2, 0, 1);
    const d = Math.hypot(ring[j]! + ex * t - x, ring[j + 1]! + ez * t - z);
    if (d >= best) continue;
    best = d;
    heading = Math.atan2(ex, ez);
  }
  return heading;
}

/** Scale at which a pit fits on the paving its tree stands on, 0 when none does. */
function pitSize(surface: Shape, x: number, z: number, yaw: number): number {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  return (
    PIT_SIZES.find((size) =>
      CORNERS.every(([u, v]) => {
        const r = PIT_HALF * size;
        return inShape(surface, x + (u * cos + v * sin) * r, z + (v * cos - u * sin) * r);
      }),
    ) ?? 0
  );
}

/** Fits a model to the measured height and crown without distorting it beyond recognition. */
function treePlacement(tree: Tree, y: number, model: TreeModel): Placement {
  const sy = MathUtils.clamp(tree.height / model.height, 0.3, 2.2);
  const palm = tree.species === "palm";
  const sx = MathUtils.clamp((tree.crown * 2) / model.crown, sy * (palm ? 0.85 : 0.58), sy * (palm ? 1.15 : 1.4));
  const tone =
    (0.9 + 0.2 * hash(tree.x, tree.z, 3)) * (tree.species === "oak" ? 0.76 : tree.species === "melia" ? 1.08 : 1);
  const warmth = (hash(tree.x, tree.z, 4) - 0.5) * 0.07;
  return {
    x: tree.x,
    y,
    z: tree.z,
    yaw: hash(tree.x, tree.z, 1) * Math.PI * 2,
    sx,
    sy,
    phase: hash(tree.x, tree.z, 2),
    variant: 0,
    tint: new Color(tone * (1 + warmth), tone, tone * (1 - warmth)),
    radius: Math.hypot(model.height * sy * 0.5, model.crown * sx * 0.62),
    height: model.height * sy,
  };
}

/** Choose the measured crown-to-height shape, rather than a random silhouette on an avenue. */
function pickModel(models: readonly TreeModel[], tree: Tree): TreeModel {
  let best: TreeModel | undefined;
  let error = Infinity;
  const prefix = `${tree.species}_`;
  const crown = tree.crown * 2;
  for (const model of models) {
    if (!model.name.startsWith(prefix)) continue;
    // Do not inflate a juvenile stem into a full-grown tree on tall, narrow LiDAR returns.
    if (model.name === "generic_1" && tree.height > 7) continue;
    // tree.crown is a radius; model.crown is a diameter. The same choice is used by the distant cards.
    const ratio = (crown * model.height) / (tree.height * model.crown);
    const difference = Math.max(ratio, 1 / ratio);
    if (difference < error) {
      best = model;
      error = difference;
    }
  }
  return best!;
}

const cardOf = (placed: Placement, model: TreeModel): Placement => ({
  ...placed,
  sx: model.card * placed.sx,
  sy: model.card * placed.sy,
  variant: model.cell,
});

/** Trees seen from afar only, as crossed cards: the same ones `placeProps` gives a loaded cell. */
export function placeCards(
  trees: readonly Tree[],
  heights: ArrayLike<number>,
  models: readonly TreeModel[],
  x: number,
  z: number,
): Instances {
  return toInstances(
    trees.map((tree, i) => {
      const model = pickModel(models, tree);
      return cardOf(treePlacement(tree, heights[i]!, model), model);
    }),
    x,
    z,
  );
}

/** Trees, their pits and street furniture of a cell whose middle is (x, z) on the map. */
export function* placeProps(
  world: Pick<WorldData, "streets" | "props"> & Partial<Pick<WorldData, "terrain">>,
  groundHeight: (x: number, z: number) => number,
  { trees: models, items }: PropModels,
  x: number,
  z: number,
): Steps<CellProps> {
  const slopeAt = (px: number, pz: number) => {
    if (!world.terrain) return;
    const dx = sampleTerrain(world.terrain, px + 0.5, pz) - sampleTerrain(world.terrain, px - 0.5, pz);
    const dz = sampleTerrain(world.terrain, px, pz + 0.5) - sampleTerrain(world.terrain, px, pz - 0.5);
    return new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(-dx, 1, -dz).normalize());
  };
  const lists = new Map<string, Placement[]>();
  const add = (name: string, placed: Placement) => {
    const list = lists.get(name);
    if (list) list.push(placed);
    else lists.set(name, [placed]);
  };
  const ground = new ShapeIndex(world.streets.surfaces);
  let prop = 0;
  for (const tree of world.props.trees) {
    if (prop % 256 === 255) yield;
    const model = pickModel(models, tree);
    const placed = { ...treePlacement(tree, groundHeight(tree.x, tree.z), model), prop: prop++ };
    add(`tree:${model.name}`, placed);
    add("cards", cardOf(placed, model));
    const surface = ground.at(tree.x, tree.z);
    if (!surface || surface.material === "soil" || surface.material === "grass") continue;
    const yaw = edgeHeading(surface.ring, tree.x, tree.z);
    const size = pitSize(surface, tree.x, tree.z, yaw);
    if (size)
      add("pit", {
        ...placed,
        sx: size,
        sy: 1,
        height: 0.1,
        radius: 0.8,
        yaw,
        prop: ANONYMOUS,
        tilt: slopeAt(tree.x, tree.z),
      });
  }
  for (const item of world.props.items) {
    const own = prop++;
    // Ground draws manhole covers as decals.
    if (item.type === "manhole") continue;
    const palette = item.type === "terrace_set" ? CANOPIES : CONTAINERS;
    const placed: Placement = {
      x: item.x,
      y: groundHeight(item.x, item.z),
      z: item.z,
      yaw: item.heading,
      sx: 1,
      sy: 1,
      phase: 0,
      variant: item.variant,
      prop: own,
      tint: palette[item.variant % palette.length]!,
      ...items[item.type]!,
    };
    const post =
      item.type === "sign" || item.type === "sign_wall" ? world.props.posts?.[item.variant - SIGN_VARIANT] : undefined;
    if (post) {
      const { numbers, variant, height, radius, pole } = platesOf(post);
      add("plates", { ...placed, variant, height, radius, tint: new Color(...numbers) });
      if (item.type === "sign")
        add("sign", { ...placed, ...pole, height: placed.height * pole.sy, radius: placed.radius * pole.sy });
    } else if (
      item.type === "lamp_post" &&
      x === -1000 &&
      z === -1000 &&
      item.z > 30 &&
      item.z < 300 &&
      item.x - 0.095 * item.z > 205 &&
      item.x - 0.095 * item.z < 246
    ) {
      // Existing surveyed lamps alongside the two carriageways of Francesc Macià.
      add("lamp_eix", { ...placed, ...items.lamp_eix });
    } else if (
      item.type === "lamp_post" &&
      x === -1000 &&
      z === -1000 &&
      item.x > 45 &&
      item.x < 235 &&
      Math.abs(item.z + 0.095 * item.x - 244) < 6
    ) {
      // The median of Avinguda dels Paraires. Both arms belong to the same breakable post.
      add("paraires", { ...placed, yaw: 0.095, height: 9.6, radius: 5.9 });
    } else add(item.type satisfies PropType, placed);
  }
  yield;
  const result: CellProps = new Map();
  for (const [name, list] of lists) result.set(name, toInstances(list, x, z));
  return result;
}
