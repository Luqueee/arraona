import type RapierModule from "@dimforge/rapier3d-compat";
import { Euler, Quaternion } from "three";
import { CAR, CELL, HALF, cellCentre } from "../../contracts";
import type { CellId } from "../../contracts";
import { PROP_KINDS, SHAPE, SHAPE_SIZE, TILE } from "./cellPhysics";
import type { CellPhysics, Mesh, Tile } from "./cellPhysics";
import { GROUPS, headingQuaternion } from "./colliders";
import type { Rapier } from "./colliders";
import type { ParkedCar } from "../spawn";

/** Tiles this near to the player, or to where it will be LEAD seconds from now, have colliders, metres. */
const REACH = 110;
export const LEAD = 1.2;
/** They lose them again beyond this. */
const KEEP = 160;
/** Tiles this near are there before anything is set down. */
const AT_ONCE = 45;
/** Travel after which the tiles are looked over again, metres. */
const REVIEW = 8;
/** Distance from the end of the map to the invisible wall, and to the last place where anything is set down. */
const WALL_INSET = 4;
const LANDING_INSET = 8;
const SIDES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** Ground, walls and shapes go to the physics engine one after the other, never in the same step. */
const PARTS = 3;
const PER_SIDE = CELL / TILE;

/** What a collider stands for. */
export interface Owner {
  body: "ground" | "wall" | "prop" | "parked";
  cell: CellId;
  /** Number of the prop, otherwise -1. */
  index: number;
  parked: ParkedCar | null;
}

/** A row of barriers across a street, `left` and `right` metres to each side of its middle. */
export interface Barrier {
  x: number;
  y: number;
  z: number;
  /** Along the street, out of the map. */
  heading: number;
  left: number;
  right: number;
}

/** A cell as it is handed over, with what depends on its neighbours. In map coordinates but for `physics`. */
export interface MapCell {
  id: CellId;
  x: number;
  z: number;
  physics: CellPhysics;
  barriers?: readonly Barrier[];
  /** Whether no car may be parked at this place. */
  keepClear?: (x: number, z: number) => boolean;
}

/** Height and depth of the barriers, metres. */
const BARRIER = { height: 1.05, depth: 0.5 };
/** From them to the invisible wall it is less than this along any street, metres. */
const DEAD_END = 20;
/** The middle of a car has to be this far before the barriers, metres. */
const CAR_ROOM = 3;
/** What lies this far beside a closed street behind the barriers is shut in as well, metres. */
const SHUT_ASIDE = 12;

interface Slot {
  cell: LoadedCell;
  tile: Tile;
  /** Middle of its cell. */
  x: number;
  z: number;
  /** How many of its parts have been handed over. */
  done: number;
  colliders: RapierModule.Collider[];
  /** Squared distance to the player or predicted position. */
  distance: number;
}

interface LoadedCell {
  id: CellId;
  physics: CellPhysics;
  slots: Slot[];
  /** Its parked cars in map coordinates, by number; null where none may stand. */
  bays: (ParkedCar | null)[];
  parked: ParkedCar[];
  /** Unit vectors point along the row to its right and out of the map. */
  barriers: (Barrier & { ax: number; az: number; ox: number; oz: number })[];
  barrierColliders: RapierModule.Collider[];
  /** Props that are broken and have no colliders. */
  gone: Set<number>;
  /** The colliders of each prop that has any now. */
  props: Map<number, RapierModule.Collider[]>;
}

const keyOf = (i: number, j: number) => i * 4096 + j;
const indexOf = (v: number) => Math.floor((v + HALF) / CELL);

function distanceSquaredTo({ tile, x, z }: Slot, px: number, pz: number): number {
  const [x0, x1, z0, z1] = tile.bounds;
  const dx = Math.max(0, x0 + x - px, px - x1 - x);
  const dz = Math.max(0, z0 + z - pz, pz - z1 - z);
  return dx * dx + dz * dz;
}

/**
 * Everything that stays put. Cells come and go as data; only the tiles around the player are colliders, handed to the
 * physics engine piece by piece, so neither the size of the map nor the arrival of a cell shows in a step.
 */
export class StaticWorld {
  /** Every cell of the map, loaded or not. */
  private readonly known = new Set<number>();
  private readonly loaded = new Map<number, LoadedCell>();
  /** Tiles still to be handed over, the nearest last. */
  private readonly wanted: Slot[] = [];
  /** Colliders whose tile is out of reach or whose cell has gone. */
  private readonly doomed: RapierModule.Collider[][] = [];
  private readonly owners = new Map<number, Owner>();
  private readonly parkedColliders = new Map<ParkedCar, RapierModule.Collider>();
  private readonly turn = new Quaternion();
  private readonly angles = new Euler();
  private reviewX = NaN;
  private reviewZ = NaN;

  /** @param map the cells of the map. Where it ends stands an invisible wall. */
  constructor(
    private readonly R: Rapier,
    private readonly physics: RapierModule.World,
    private readonly map: readonly CellId[],
  ) {
    for (const id of map) {
      const { x, z } = cellCentre(id);
      this.known.add(keyOf(x / CELL, z / CELL));
    }
    const out = HALF - WALL_INSET + 5;
    for (const id of map) {
      const { x, z } = cellCentre(id);
      for (const [dx, dz] of SIDES) {
        if (this.known.has(keyOf(x / CELL + dx, z / CELL + dz))) continue;
        physics.createCollider(
          R.ColliderDesc.cuboid(dx === 0 ? HALF : 5, 400, dz === 0 ? HALF : 5)
            .setTranslation(x + dx * out, 0, z + dz * out)
            .setFriction(0.1)
            .setCollisionGroups(GROUPS.boundary),
        );
      }
    }
  }

  add({ id, x, z, physics, barriers = [], keepClear }: MapCell) {
    const bays = physics.parked.map((car) => {
      const at = { ...car, x: car.x + x, z: car.z + z };
      return keepClear?.(at.x, at.z) ? null : at;
    });
    const cell: LoadedCell = {
      id,
      physics,
      slots: [],
      bays,
      parked: bays.filter((car) => car !== null),
      barriers: barriers.map((barrier) => this.withDirections(barrier)),
      barrierColliders: barriers.map((barrier) => this.addBarrier(barrier)),
      gone: new Set(),
      props: new Map(),
    };
    cell.slots = physics.tiles.map((tile): Slot => ({ cell, tile, x, z, done: 0, colliders: [], distance: 0 }));
    this.loaded.set(keyOf(x / CELL, z / CELL), cell);
    this.reviewX = NaN;
  }

  private withDirections(barrier: Barrier) {
    const sin = Math.sin(barrier.heading);
    const cos = Math.cos(barrier.heading);
    return { ...barrier, ax: cos, az: -sin, ox: -sin, oz: -cos };
  }

  private addBarrier({ x, y, z, heading, left, right }: Barrier): RapierModule.Collider {
    const { height, depth } = BARRIER;
    const aside = (right - left) / 2;
    return this.physics.createCollider(
      this.R.ColliderDesc.cuboid((left + right) / 2, height / 2, depth / 2)
        .setTranslation(x + Math.cos(heading) * aside, y + height / 2, z - Math.sin(heading) * aside)
        .setRotation(headingQuaternion(heading))
        .setFriction(0.3)
        .setCollisionGroups(GROUPS.slim),
    );
  }

  /** Metres from a point to the face of the first row of barriers in this direction, or Infinity. */
  toBarrier(x: number, y: number, z: number, dx: number, dz: number, reach: number): number {
    let nearest = Infinity;
    for (const { barriers } of this.loaded.values()) {
      for (const { x: bx, y: by, z: bz, ax, az, ox, oz, left, right } of barriers) {
        const approach = dx * ox + dz * oz;
        if (approach < 0.05 || Math.abs(by - y) > 4) continue;
        const ahead = ((bx - x) * ox + (bz - z) * oz - BARRIER.depth / 2) / approach;
        if (ahead < 0 || ahead > Math.min(reach, nearest)) continue;
        const along = (x + dx * ahead - bx) * ax + (z + dz * ahead - bz) * az;
        if (along > -left - 1 && along < right + 1) nearest = ahead;
      }
    }
    return nearest;
  }

  /** Whether a point lies between a row of barriers and the end of the map, where nobody gets out again. */
  isShutIn(x: number, z: number): boolean {
    return this.metresShutIn(x, z) > 0;
  }

  /** The point itself, or the one before the barriers if it is shut in behind them. */
  outOfDeadEnd(x: number, z: number): { x: number; z: number } {
    const way = { x: 0, z: 0 };
    const metres = this.metresShutIn(x, z, way);
    return { x: x - way.x * metres, z: z - way.z * metres };
  }

  /** How far back it is to the open street, and in `way` the direction that led in. 0 for a point in the open. */
  private metresShutIn(x: number, z: number, way = { x: 0, z: 0 }): number {
    for (const { barriers } of this.loaded.values()) {
      for (const { x: bx, z: bz, ax, az, ox, oz, left, right } of barriers) {
        const out = (x - bx) * ox + (z - bz) * oz;
        const along = (x - bx) * ax + (z - bz) * az;
        if (out <= -CAR_ROOM || out > DEAD_END || along < -left - SHUT_ASIDE || along > right + SHUT_ASIDE) continue;
        way.x = ox;
        way.z = oz;
        return out + CAR_ROOM;
      }
    }
    return 0;
  }

  private cellOf(id: CellId): LoadedCell | undefined {
    const { x, z } = cellCentre(id);
    return this.loaded.get(keyOf(x / CELL, z / CELL));
  }

  /** The parked cars of a loaded cell, always the same objects while it is loaded. */
  parkedIn(id: CellId): readonly ParkedCar[] {
    return this.cellOf(id)?.parked ?? [];
  }

  /** Adds the parked cars within `reach` metres to `out`. */
  parkedNear(x: number, z: number, reach: number, out: ParkedCar[]) {
    for (const { parked } of this.loaded.values()) {
      for (const car of parked) if (Math.abs(car.x - x) < reach && Math.abs(car.z - z) < reach) out.push(car);
    }
  }

  /** Whose collider this is; undefined for bodies that move and for the end of the map. */
  ownerOf(collider: RapierModule.Collider): Owner | undefined {
    return this.owners.get(collider.handle);
  }

  /** What kind of prop this is. The cell has to be loaded. */
  kindOf(id: CellId, prop: number): (typeof PROP_KINDS)[number] {
    return PROP_KINDS[this.cellOf(id)?.physics.props.kinds[prop] ?? 0]!;
  }

  /** Takes the colliders of a prop out of the world or puts them back. Lasts until its cell leaves. */
  setGone(id: CellId, prop: number, gone: boolean) {
    const cell = this.cellOf(id);
    if (!cell) return;
    if (gone) cell.gone.add(prop);
    else cell.gone.delete(prop);
    for (const collider of cell.props.get(prop) ?? []) collider.setEnabled(!gone);
  }

  /** After a parked car has moved: its collider follows, and exists only while the car is not loose. */
  settleParked(car: ParkedCar) {
    const collider = this.parkedColliders.get(car);
    if (!collider) return;
    collider.setEnabled(!car.loose);
    if (car.loose) return;
    collider.setRotation(this.turn.setFromEuler(this.angles.set(car.pitch, car.heading, car.roll, "YXZ")));
    collider.setTranslation({ x: car.x, y: car.y + CAR.height / 2 + 0.06, z: car.z });
  }

  remove(id: CellId) {
    const { x, z } = cellCentre(id);
    const key = keyOf(x / CELL, z / CELL);
    const cell = this.loaded.get(key);
    if (!cell) return;
    for (const slot of cell.slots) this.drop(slot);
    this.doomed.push(cell.barrierColliders);
    this.loaded.delete(key);
    this.reviewX = NaN;
  }

  /** Hands over or takes back at most one piece. Called once per step with where the player is and how fast it goes. */
  follow(x: number, z: number, vx: number, vz: number) {
    // NaN after a cell has come or gone.
    if (!(Math.abs(x - this.reviewX) + Math.abs(z - this.reviewZ) < REVIEW)) this.review(x, z, vx, vz);
    const slot = this.wanted.at(-1);
    if (slot) {
      this.handOver(slot);
      if (slot.done === PARTS) this.wanted.pop();
      return;
    }
    const colliders = this.doomed.pop();
    if (colliders) for (const collider of colliders) this.physics.removeCollider(collider, false);
  }

  /** Completes the tiles around a point at once. @returns whether any was missing. */
  ensure(x: number, z: number): boolean {
    let any = false;
    for (const { slots } of this.loaded.values()) {
      for (const slot of slots) {
        if (slot.done === PARTS || distanceSquaredTo(slot, x, z) > AT_ONCE * AT_ONCE) continue;
        while (slot.done < PARTS) this.handOver(slot);
        any = true;
      }
    }
    if (any) this.reviewX = NaN;
    return any;
  }

  /**
   * Whether the map goes on at this point but cannot be driven on yet.
   * @param near also asks for its colliders, which far ahead are not there yet and need not be.
   */
  isMissing(x: number, z: number, near: boolean): boolean {
    const i = indexOf(x);
    const j = indexOf(z);
    const key = keyOf(i, j);
    if (!this.known.has(key)) return false;
    const cell = this.loaded.get(key);
    if (!cell) return true;
    const column = Math.floor((x + HALF - i * CELL) / TILE);
    const row = Math.floor((z + HALF - j * CELL) / TILE);
    return near && cell.slots[row * PER_SIDE + column]!.done === 0;
  }

  /** Whether the map has no cell at this point. */
  isOutside(x: number, z: number): boolean {
    return !this.known.has(keyOf(indexOf(x), indexOf(z)));
  }

  /** Nothing in the cell at this point lies below this. */
  lowestAt(x: number, z: number): number {
    return this.loaded.get(keyOf(indexOf(x), indexOf(z)))?.physics.lowest ?? -Infinity;
  }

  /** The point of the map nearest to this one that is not right at its end. */
  clamp(x: number, z: number): { x: number; z: number } {
    let best = { x, z };
    let nearest = Infinity;
    for (const id of this.map) {
      const cell = cellCentre(id);
      const i = cell.x / CELL;
      const j = cell.z / CELL;
      const room = (di: number, dj: number) => (this.known.has(keyOf(i + di, j + dj)) ? HALF : HALF - LANDING_INSET);
      const at = {
        x: Math.max(cell.x - room(-1, 0), Math.min(cell.x + room(1, 0), x)),
        z: Math.max(cell.z - room(0, -1), Math.min(cell.z + room(0, 1), z)),
      };
      const distance = Math.hypot(at.x - x, at.z - z);
      if (distance >= nearest) continue;
      nearest = distance;
      best = at;
    }
    return best;
  }

  private review(x: number, z: number, vx: number, vz: number) {
    this.reviewX = x;
    this.reviewZ = z;
    const { wanted } = this;
    wanted.length = 0;
    const aheadX = x + vx * LEAD;
    const aheadZ = z + vz * LEAD;
    for (const { slots } of this.loaded.values()) {
      for (const slot of slots) {
        const distance = distanceSquaredTo(slot, x, z);
        // A complete tile within the keep radius cannot be wanted or dropped,
        // regardless of the predicted position.
        if (slot.done === PARTS && distance <= KEEP * KEEP) continue;
        slot.distance = Math.min(distance, distanceSquaredTo(slot, aheadX, aheadZ));
        if (slot.distance < REACH * REACH) {
          if (slot.done < PARTS) wanted.push(slot);
        } else if (slot.distance > KEEP * KEEP && slot.done !== 0) this.drop(slot);
      }
    }
    wanted.sort((a, b) => b.distance - a.distance);
  }

  private drop(slot: Slot) {
    slot.done = 0;
    if (slot.colliders.length === 0) return;
    for (const { handle } of slot.colliders) {
      const owner = this.owners.get(handle);
      if (owner?.parked) this.parkedColliders.delete(owner.parked);
      else if (owner?.body === "prop") slot.cell.props.delete(owner.index);
      this.owners.delete(handle);
    }
    this.doomed.push(slot.colliders);
    slot.colliders = [];
  }

  /** Gives the next part of a tile its colliders, skipping parts that it does not have. */
  private handOver(slot: Slot) {
    const { ground, walls, shapes } = slot.tile;
    if (slot.done === 0) {
      slot.done = 1;
      if (ground) return this.addMesh(slot, "ground", ground, 0.8);
    }
    if (slot.done === 1) {
      slot.done = 2;
      if (walls) return this.addMesh(slot, "wall", walls, 0.35);
    }
    slot.done = PARTS;
    this.addShapes(slot, shapes);
  }

  private addMesh(slot: Slot, body: "ground" | "wall", { positions, indices }: Mesh, friction: number) {
    const { ColliderDesc, TriMeshFlags } = this.R;
    const collider = this.physics.createCollider(
      ColliderDesc.trimesh(positions, indices, TriMeshFlags.FIX_INTERNAL_EDGES)
        .setTranslation(slot.x, 0, slot.z)
        .setFriction(friction)
        .setCollisionGroups(GROUPS.solid),
    );
    slot.colliders.push(collider);
    this.owners.set(collider.handle, { body, cell: slot.cell.id, index: -1, parked: null });
  }

  private addShapes(slot: Slot, shapes: Float32Array) {
    const { ColliderDesc } = this.R;
    const { id, bays, gone, props } = slot.cell;
    for (let i = 0; i < shapes.length; i += SHAPE_SIZE) {
      const kind = shapes[i]!;
      const index = shapes[i + 11]!;
      if (kind === SHAPE.parked && !bays[index]) continue;
      const hx = shapes[i + 4]!;
      const hy = shapes[i + 5]!;
      const hz = shapes[i + 6]!;
      const desc =
        kind === SHAPE.box
          ? ColliderDesc.cuboid(hx, hy, hz)
          : kind === SHAPE.cylinder
            ? ColliderDesc.cylinder(hy, hx)
            : ColliderDesc.roundCuboid(hx, hy, hz, 0.12);
      if (kind === SHAPE.parked) desc.setFriction(0.35);
      desc
        .setTranslation(shapes[i + 1]! + slot.x, shapes[i + 2]!, shapes[i + 3]! + slot.z)
        .setRotation({ x: shapes[i + 7]!, y: shapes[i + 8]!, z: shapes[i + 9]!, w: shapes[i + 10]! })
        .setCollisionGroups(kind === SHAPE.parked ? GROUPS.parked : GROUPS.slim);
      const collider = this.physics.createCollider(desc);
      slot.colliders.push(collider);
      if (kind === SHAPE.parked) {
        const car = bays[index]!;
        this.owners.set(collider.handle, { body: "parked", cell: id, index: -1, parked: car });
        this.parkedColliders.set(car, collider);
        // It may have been knocked away since the tile was made.
        this.settleParked(car);
        continue;
      }
      this.owners.set(collider.handle, { body: "prop", cell: id, index, parked: null });
      const own = props.get(index);
      if (own) own.push(collider);
      else props.set(index, [collider]);
      if (gone.has(index)) collider.setEnabled(false);
    }
  }
}
