import type RapierModule from "@dimforge/rapier3d-compat";
import { HALF } from "../contracts";
import type { CellId } from "../contracts";
import { PLACE_SIZE, PROP_KINDS, TILE } from "../player/physics/cellPhysics";
import type { CellPhysics } from "../player/physics/cellPhysics";
import { GROUPS } from "../player/physics/colliders";
import type { GroundHeight, Rapier } from "../player/physics/colliders";
import { emitHit, hit, setSide } from "../player/hits";
import type { HitBody, HitMaterial } from "../player/hits";
import type { StaticWorld } from "../player/physics/staticWorld";
import { KINDS, STUMP, TREES, allPieces, treeMass, treeSize, trunkHold, trunkRadius } from "./kinds";
import type { Bit, Fragment, PieceKind, PropKind } from "./kinds";
import { useDamage } from "./restore";
import { damageInCell, onSharedDamage, shareDamage } from "./shared";
import type { StreetDamage } from "./shared";

/** Pieces there can be at once, and how many of them can move. */
export const PIECES = 160;
export const BODIES = 48;
/** Pieces nearer than this to the player can move; beyond the second distance they are only looked at, metres. */
const NEAR = 70;
const FAR = 100;
/** Out of sight for sure, metres, when room is needed. */
const UNSEEN = 45;
/** Time between looks at who is near, seconds. */
const LOOK = 0.25;
/** A piece still on the move after this long is slowed down until it lies still, seconds. */
const RESTLESS = 9;
const DAMPING = { linear: 0.05, angular: 1.1 } as const;
const HEAVY_DAMPING = { linear: 2, angular: 5 } as const;

/** Slower than this nothing happens to anything, m/s. */
const LEAST = 0.35;
/** The front corners of a car are cut off by this much across and along, metres. */
const CORNER = [0.28, 0.42] as const;
/** A blow that something withstands wears it out by up to this share of its strength. */
const WEAR = 0.45;
/** Furthest lean of a worn post, and that of one bent over, radians. */
const LEAN = 0.2;
const BENT = 1.05;
/** The same contact counts again after this long, seconds. */
const AGAIN = 0.5;
/** The top of a torn post tips over at this rate, rad/s; from the first speed on the foot is kicked away instead, m/s. */
const TIPPING = 1.7;
const KICK = 16;
/** What a car still pushes ahead of it after this many looks, if it is no heavier than this, tumbles off. */
const HELD = 2;
const TUMBLES = 100;
/** Nothing stays in front of a car for long: it slips off to the side it was hit on, m/s and per m/s of the car. */
const SLIP = [1.1, 0.13] as const;
const PER_SIDE = (2 * HALF) / TILE;
const NO_COLLISION = 0;

/** Whatever drives into things: the player's car or a wreck of the traffic. */
export interface Striker {
  body: Extract<HitBody, "player" | "traffic">;
  index: number;
  /** Its origin is on the ground in the middle of the car. */
  rigid: RapierModule.RigidBody;
  heading: number;
  halfWidth: number;
  halfLength: number;
  mass: number;
  /** About the vertical, kg m². */
  inertia: number;
}

/** What the street looks like. Slots number the pieces. All in map coordinates. */
export interface StreetView {
  hide(cell: CellId, prop: number, hidden: boolean): void;
  hidePanes(cell: CellId, prop: number, hidden: boolean): void;
  setDark(cell: CellId, prop: number, dark: boolean): void;
  /** Tilts it about its foot by `angle` towards the unit vector (dx, dz). */
  lean(cell: CellId, prop: number, dx: number, dz: number, angle: number): void;
  /** The slot shows what stands there, turned by `heading` at first. */
  showWhole(slot: number, cell: CellId, prop: number, heading: number): void;
  showPiece(slot: number, model: string, cell: CellId, prop: number, size: number): void;
  move(slot: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number): void;
  clear(slot: number): void;
}

/** What else is to be seen and heard of it. */
export interface StreetEffects {
  emit(bit: Bit, x: number, y: number, z: number, vx: number, vy: number, vz: number, count: number): void;
  sound(material: HitMaterial, energy: number, x: number, z: number): void;
  signal(cell: CellId, index: number): void;
  advance(dt: number): void;
}

/** 0 whole, 1 panes gone, 2 bent over, 3 torn off or fallen apart. */
type Stage = 0 | 1 | 2 | 3;

interface Cell {
  id: CellId;
  x: number;
  z: number;
  props: CellPhysics["props"];
  /** Numbers of the props that can be hit, tile by tile, and where each tile begins. */
  order: Uint16Array;
  starts: Uint32Array;
  stage: Uint8Array;
  wear: Float32Array;
  /** When it was last touched. */
  touched: Float32Array;
  leanX: Float32Array;
  leanZ: Float32Array;
}

interface Piece {
  used: boolean;
  kind: PieceKind;
  cell: CellId;
  prop: number;
  mass: number;
  body: number;
  born: number;
  moving: boolean;
  /** Looks in a row that found it carried along by the player's car. */
  held: number;
  /** Position and rotation after the last step and the one before. */
  now: Float64Array;
  before: Float64Array;
}

/** Water shooting out of a broken pipe. */
interface Leak {
  cell: CellId;
  x: number;
  y: number;
  z: number;
  left: number;
}

interface Slot {
  rigid: RapierModule.RigidBody;
  colliders: [RapierModule.Collider, RapierModule.Collider];
  piece: number;
}

const TREE = PROP_KINDS.indexOf("tree");
const ANY = [...allPieces()][0]!;
const LEAKS = 6;
/** Bursts of drops, seconds apart, and how many each time. */
const SPURT = 0.03;
const DROPS = 16;

function indexTiles({ kinds, places }: CellPhysics["props"]): Pick<Cell, "order" | "starts"> {
  const starts = new Uint32Array(PER_SIDE * PER_SIDE + 1);
  const tileOf = (i: number) => {
    const column = Math.floor((places[i * PLACE_SIZE]! + HALF) / TILE);
    const row = Math.floor((places[i * PLACE_SIZE + 2]! + HALF) / TILE);
    return Math.min(PER_SIDE - 1, Math.max(0, row)) * PER_SIDE + Math.min(PER_SIDE - 1, Math.max(0, column));
  };
  const counts = (i: number) => kinds[i] === TREE || kindOf(kinds[i]!) !== undefined;
  for (let i = 0; i < kinds.length; i++) if (counts(i)) starts[tileOf(i) + 1]!++;
  for (let t = 0; t < PER_SIDE * PER_SIDE; t++) starts[t + 1]! += starts[t]!;
  const order = new Uint16Array(starts.at(-1)!);
  const next = starts.slice();
  for (let i = 0; i < kinds.length; i++) if (counts(i)) order[next[tileOf(i)]!++] = i;
  return { order, starts };
}

const TABLE = PROP_KINDS.map((name) => (name === "tree" ? undefined : KINDS[name]));
const kindOf = (kind: number): PropKind | undefined => TABLE[kind];

/**
 * Street furniture and trees that give way. They are part of the static world until a car is about to hit them hard
 * enough: then their colliders go, the car pays for the work, and loose pieces from a fixed stock take their place.
 */
export class Street {
  view: StreetView | null = null;
  effects: StreetEffects | null = null;
  /** Pieces in use, for tests and budgets. */
  used = 0;
  private readonly cells = new Map<CellId, Cell>();
  private readonly unlisten: () => void;
  private readonly pieces: Piece[] = [];
  private readonly bodies: Slot[] = [];
  private readonly shapes = new Map<PieceKind, RapierModule.Shape[]>();
  private readonly leaks: Leak[] = Array.from({ length: LEAKS }, () => ({ cell: "0_0", x: 0, y: 0, z: 0, left: 0 }));
  private sinceSpurt = 0;
  private clock = 0;
  private sinceLook = 0;
  private broken = 0;
  /** Something has moved since publish() last ran. */
  private stirred = false;
  /** Of the striker at hand: origin, centre of mass, velocity and spin. */
  private readonly origin = { x: 0, y: 0, z: 0 };
  private readonly com = { x: 0, y: 0, z: 0 };
  private readonly velocity = { x: 0, y: 0, z: 0 };
  private readonly rotation = { x: 0, y: 0, z: 0 };
  /** To which side of the car the thing at hand slips off: 1 is left of the push, -1 right. */
  private side: 1 | -1 = 1;
  /** The player's car: place and velocity on the plan. */
  private readonly car = { x: 0, z: 0, vx: 0, vz: 0 };
  private readonly at = { x: 0, y: 0, z: 0 };
  private readonly push = { x: 0, y: 0, z: 0 };
  private readonly spin = { x: 0, y: 0, z: 0 };
  private readonly turn = { x: 0, y: 0, z: 0, w: 1 };
  /** The contact at hand: gap, direction from the car to the prop, and place. */
  private gap = 0;
  private nx = 0;
  private nz = 0;
  private px = 0;
  private pz = 0;

  constructor(
    R: Rapier,
    physics: RapierModule.World,
    private readonly ground: StaticWorld,
    private readonly groundHeight: GroundHeight,
  ) {
    this.unlisten = onSharedDamage((damage) => this.applyShared(damage));
    for (const kind of allPieces()) {
      this.shapes.set(
        kind,
        kind.shapes.map(({ half: [x, y, z] }) => new R.Cuboid(x, y, z)),
      );
    }
    for (let i = 0; i < BODIES; i++) {
      const rigid = physics.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, -500, 0).setEnabled(false));
      const collider = () =>
        physics.createCollider(
          R.ColliderDesc.cuboid(0.1, 0.1, 0.1).setFriction(0.55).setRestitution(0.15).setCollisionGroups(NO_COLLISION),
          rigid,
        );
      this.bodies.push({ rigid, colliders: [collider(), collider()], piece: -1 });
    }
    for (let i = 0; i < PIECES; i++) {
      this.pieces.push({
        used: false,
        kind: ANY,
        cell: "0_0",
        prop: 0,
        mass: 0,
        body: -1,
        born: 0,
        moving: false,
        held: 0,
        now: new Float64Array(7),
        before: new Float64Array(7),
      });
    }
  }

  addCell(id: CellId, x: number, z: number, props: CellPhysics["props"]) {
    const count = props.kinds.length;
    this.cells.set(id, {
      id,
      x,
      z,
      props,
      ...indexTiles(props),
      stage: new Uint8Array(count),
      wear: new Float32Array(count),
      touched: new Float32Array(count).fill(-1),
      leanX: new Float32Array(count),
      leanZ: new Float32Array(count),
    });
    for (const damage of damageInCell(id)) this.applyShared(damage);
  }

  dispose() {
    this.unlisten();
  }

  private applyShared(damage: StreetDamage) {
    const cell = this.cells.get(damage.cell);
    const i = damage.prop;
    if (!cell || i < 0 || i >= cell.stage.length || cell.stage[i]! >= damage.stage) return;
    if (cell.stage[i] === 0) this.broken++;
    cell.stage[i] = damage.stage;
    cell.leanX[i] = damage.dx;
    cell.leanZ[i] = damage.dz;
    if (damage.stage >= 2) {
      this.ground.setGone(cell.id, i, true);
      if (PROP_KINDS[cell.props.kinds[i]!] === "signal") this.effects?.signal(cell.id, cell.props.variants[i]!);
    }
    this.view?.hidePanes(cell.id, i, true);
    if (damage.stage === 2) {
      this.view?.setDark(cell.id, i, true);
      this.view?.lean(cell.id, i, damage.dx, damage.dz, BENT);
    } else if (damage.stage === 3) {
      this.view?.hide(cell.id, i, true);
      const at = i * PLACE_SIZE;
      const { places, kinds } = cell.props;
      const tree = kinds[i] === TREE;
      const stump = tree ? STUMP : kindOf(kinds[i]!)?.stump;
      if (stump)
        this.place(
          stump,
          cell,
          i,
          cell.x + places[at]!,
          places[at + 1]!,
          cell.z + places[at + 2]!,
          places[at + 3]!,
          tree ? trunkRadius(places[at + 4]!) : 1,
        );
    }
    this.report();
  }

  private share(cell: Cell, i: number, dx: number, dz: number) {
    const at = i * PLACE_SIZE;
    shareDamage({
      cell: cell.id,
      prop: i,
      stage: cell.stage[i] as 1 | 2 | 3,
      x: cell.x + cell.props.places[at]!,
      z: cell.z + cell.props.places[at + 2]!,
      dx,
      dz,
    });
  }

  removeCell(id: CellId) {
    const cell = this.cells.get(id);
    if (!cell) return;
    for (let i = 0; i < PIECES; i++) if (this.pieces[i]!.used && this.pieces[i]!.cell === id) this.discard(i);
    for (const stage of cell.stage) if (stage > 0) this.broken--;
    for (const leak of this.leaks) if (leak.cell === id) leak.left = 0;
    this.mend(cell);
    this.cells.delete(id);
    this.report();
  }

  /** Puts everything back. */
  restore() {
    for (let i = 0; i < PIECES; i++) if (this.pieces[i]!.used) this.discard(i);
    for (const leak of this.leaks) leak.left = 0;
    for (const cell of this.cells.values()) this.mend(cell);
    this.broken = 0;
    this.report();
  }

  private mend(cell: Cell) {
    for (let i = 0; i < cell.stage.length; i++) {
      if (cell.stage[i] === 0 && cell.wear[i] === 0) continue;
      this.ground.setGone(cell.id, i, false);
      this.view?.hide(cell.id, i, false);
      this.view?.hidePanes(cell.id, i, false);
      this.view?.setDark(cell.id, i, false);
      this.view?.lean(cell.id, i, 0, 1, 0);
    }
    cell.stage.fill(0);
    cell.wear.fill(0);
    cell.touched.fill(-1);
  }

  /** Shows the state of a cell that has just appeared on the screen: it can be driven through before it is seen. */
  dress(id: CellId) {
    const cell = this.cells.get(id);
    const { view } = this;
    if (!cell || !view) return;
    for (let i = 0; i < cell.stage.length; i++) {
      const stage = cell.stage[i] as Stage;
      if (stage === 0 && cell.wear[i] === 0) continue;
      if (stage >= 2 && PROP_KINDS[cell.props.kinds[i]!] === "signal")
        this.effects?.signal(id, cell.props.variants[i]!);
      if (stage === 3) view.hide(id, i, true);
      if (stage > 0) view.hidePanes(id, i, true);
      if (stage === 2) view.setDark(id, i, true);
      if (stage < 3) view.lean(id, i, cell.leanX[i]!, cell.leanZ[i]!, stage === 2 ? BENT : cell.wear[i]! * LEAN);
    }
    for (let slot = 0; slot < PIECES; slot++) {
      const piece = this.pieces[slot]!;
      if (piece.used && piece.cell === id) this.show(slot, piece, cell);
    }
  }

  private report() {
    if (useDamage.getState().broken !== this.broken) useDamage.setState({ broken: this.broken });
  }

  // ---------- being hit ----------

  /** Breaks whatever a car is about to run into. Before the physics step, once the car has its new speed. */
  strike(striker: Striker, dt: number) {
    const { rigid, halfLength } = striker;
    rigid.linvel(this.velocity);
    rigid.translation(this.origin);
    const { x, z } = this.origin;
    if (striker.body === "player") {
      this.car.x = x;
      this.car.z = z;
      this.car.vx = this.velocity.x;
      this.car.vz = this.velocity.z;
    }
    if (Math.hypot(this.velocity.x, this.velocity.z) < LEAST) return;
    rigid.angvel(this.rotation);
    rigid.worldCom(this.com);
    const reach = halfLength + 2.2;
    for (const cell of this.cells.values()) {
      const lx = x - cell.x + HALF;
      const lz = z - cell.z + HALF;
      const c0 = Math.max(0, Math.floor((lx - reach) / TILE));
      const c1 = Math.min(PER_SIDE - 1, Math.floor((lx + reach) / TILE));
      const r0 = Math.max(0, Math.floor((lz - reach) / TILE));
      const r1 = Math.min(PER_SIDE - 1, Math.floor((lz + reach) / TILE));
      const { places } = cell.props;
      for (let row = r0; row <= r1; row++) {
        for (let column = c0; column <= c1; column++) {
          const tile = row * PER_SIDE + column;
          for (let k = cell.starts[tile]!; k < cell.starts[tile + 1]!; k++) {
            const i = cell.order[k]!;
            const at = i * PLACE_SIZE;
            const dx = places[at]! + cell.x - x;
            const dz = places[at + 2]! + cell.z - z;
            if (dx * dx + dz * dz > reach * reach || cell.stage[i]! >= 2) continue;
            this.consider(striker, dt, cell, i, dx, dz);
          }
        }
      }
    }
  }

  private consider(striker: Striker, dt: number, cell: Cell, i: number, dx: number, dz: number) {
    const { kinds, places } = cell.props;
    const at = i * PLACE_SIZE;
    const tree = kinds[i] === TREE;
    const kind = kindOf(kinds[i]!);
    const heading = places[at + 3]!;
    const size = places[at + 4]!;
    const foot = places[at + 1]!;
    let halfX: number;
    let halfZ: number;
    let round = true;
    if (tree) halfX = halfZ = trunkRadius(size);
    else {
      [halfX, halfZ] = kind!.half;
      ({ round } = kind!);
      const [cx, cz] = kind!.centre;
      dx += Math.cos(heading) * cx + Math.sin(heading) * cz;
      dz += -Math.sin(heading) * cx + Math.cos(heading) * cz;
    }
    const { origin, com, velocity, rotation } = this;
    if (origin.y > foot + (tree ? size : kind!.height) || origin.y < foot - 1.6) return;
    this.measure(striker, dx, dz, halfX, halfZ, round, heading);
    const { nx, nz } = this;
    const x = origin.x + this.px;
    const z = origin.z + this.pz;
    // Of the point of the car that touches, from its centre of mass.
    const ax = x - com.x;
    const az = z - com.z;
    const speed = (velocity.x + rotation.y * az) * nx + (velocity.z - rotation.y * ax) * nz;
    if (speed < LEAST || this.gap > speed * dt * 1.5 + 0.03) return;
    // How hard the car is to stop at that point: off centre it turns away instead.
    const arm = az * nx - ax * nz;
    const mass = 1 / (1 / striker.mass + (arm * arm) / striker.inertia);
    const energy = 0.5 * mass * speed * speed;

    if (kind?.panes !== undefined && cell.stage[i] === 0 && speed > kind.panes) {
      this.breakPanes(cell, i, nx * speed, nz * speed);
      this.share(cell, i, nx, nz);
    }
    const hold = (tree ? trunkHold(size) : kind!.hold) * (1 - cell.wear[i]!);
    if (energy < hold) {
      this.withstand(cell, i, energy, hold, nx, nz, tree, size, x, z, speed);
      return;
    }
    const crushed = !tree && kind!.shatters && speed >= kind!.shatters.from ? kind!.shatters : undefined;
    const left = Math.max(0, speed * speed - (2 * (hold + (crushed?.work ?? 0))) / mass);
    // Posts and trunks go along with the car; what is free to move is left to the solver, which meets it next.
    const carried = tree || kind!.post ? (tree ? treeMass(size) : kind!.whole.mass) : 0;
    const after = (Math.sqrt(left) * mass) / (mass + carried);
    const impulse = mass * (speed - after);
    this.at.x = x;
    this.at.y = com.y;
    this.at.z = z;
    this.push.x = -nx * impulse;
    this.push.y = 0;
    this.push.z = -nz * impulse;
    striker.rigid.applyImpulseAtPoint(this.push, this.at, true);
    // The next thing in its way meets a slower car.
    striker.rigid.linvel(velocity);
    striker.rigid.angvel(rotation);

    // Left of the push is (nz, -nx).
    const offset = (origin.x + dx - com.x) * nz - (origin.z + dz - com.z) * nx;
    this.side = (Math.abs(offset) > 0.08 ? offset : Math.random() - 0.5) > 0 ? 1 : -1;
    const material: HitMaterial = tree ? "tree" : kind!.material;
    const height = foot + 0.45;
    if (tree) this.fell(cell, i, size, nx, nz, after, speed);
    else this.tear(cell, i, kind!, crushed?.into, nx, nz, after, speed);
    this.share(cell, i, nx, nz);
    this.effects?.sound(material, energy, x, z);
    hit.x = x;
    hit.y = height;
    hit.z = z;
    hit.nx = -nx;
    hit.ny = 0;
    hit.nz = -nz;
    hit.speed = speed;
    // A loose body takes its share in the next step, but the bodywork feels it now.
    const loose = tree || carried > 0 ? 0 : kind!.whole.mass;
    hit.impulse = impulse + (mass * loose * after) / (mass + loose);
    setSide(hit.a, striker.body, "car", striker.halfWidth, striker.index);
    setSide(hit.b, "prop", material, tree ? halfX : kind!.radius, i, cell.id);
    emitHit(hit);
  }

  /** Gap and direction between the outline of the car and that of a prop whose centre is (dx, dz) from the car's. */
  private measure(
    striker: Striker,
    dx: number,
    dz: number,
    halfX: number,
    halfZ: number,
    round: boolean,
    heading: number,
  ) {
    const { halfWidth: w, halfLength: l } = striker;
    const fx = -Math.sin(striker.heading);
    const fz = -Math.cos(striker.heading);
    const rx = -fz;
    const rz = fx;
    const ux = Math.cos(heading);
    const uz = -Math.sin(heading);
    this.gap = -Infinity;
    const slant = 1 / Math.hypot(CORNER[0], CORNER[1]);
    const ca = CORNER[0] * slant;
    const cb = CORNER[1] * slant;
    const axes = round ? 4 : 6;
    let reachCar = 0;
    for (let k = 0; k < axes; k++) {
      // Length and width of the car, its two slanted corners, and the sides of a box.
      let x =
        k === 0 ? fx : k === 1 ? rx : k === 2 ? fx * ca + rx * cb : k === 3 ? fx * ca - rx * cb : k === 4 ? ux : -uz;
      let z =
        k === 0 ? fz : k === 1 ? rz : k === 2 ? fz * ca + rz * cb : k === 3 ? fz * ca - rz * cb : k === 4 ? uz : ux;
      const d = dx * x + dz * z;
      if (d < 0) {
        x = -x;
        z = -z;
      }
      const along = Math.abs(x * fx + z * fz);
      const aside = Math.abs(x * rx + z * rz);
      const own = Math.max(along * l + aside * (w - CORNER[0]), along * (l - CORNER[1]) + aside * w);
      const other = round ? halfX : Math.abs(x * ux + z * uz) * halfX + Math.abs(x * uz - z * ux) * halfZ;
      const gap = Math.abs(d) - own - other;
      if (gap <= this.gap) continue;
      this.gap = gap;
      this.nx = x;
      this.nz = z;
      reachCar = own;
    }
    // Along the face that touches, the middle of what both cover.
    const tx = -this.nz;
    const tz = this.nx;
    const along = Math.abs(tx * fx + tz * fz);
    const aside = Math.abs(tx * rx + tz * rz);
    const own = along * (l - CORNER[1]) + aside * (w - CORNER[0]);
    const other = round ? halfX : Math.abs(tx * ux + tz * uz) * halfX + Math.abs(tx * uz - tz * ux) * halfZ;
    const d = dx * tx + dz * tz;
    const middle = (Math.max(-own, d - other) + Math.min(own, d + other)) / 2;
    const side = Math.min(own, Math.max(-own, middle));
    this.px = this.nx * reachCar + tx * side;
    this.pz = this.nz * reachCar + tz * side;
  }

  /** It holds: the solver stops the car. The blow leaves its mark. */
  private withstand(
    cell: Cell,
    i: number,
    energy: number,
    hold: number,
    nx: number,
    nz: number,
    tree: boolean,
    size: number,
    x: number,
    z: number,
    speed: number,
  ) {
    const fresh = this.clock - cell.touched[i]! > AGAIN || cell.touched[i]! < 0;
    cell.touched[i] = this.clock;
    if (!fresh || speed < 2) return;
    const foot = cell.props.places[i * PLACE_SIZE + 1]!;
    if (tree) {
      const force = Math.min(1, speed / 14);
      this.effects?.emit(
        "bark",
        x,
        foot + 0.5,
        z,
        -nx * speed * 0.15,
        1.2,
        -nz * speed * 0.15,
        Math.round(6 + 16 * force),
      );
      this.effects?.emit("leaf", x, foot + size * 0.72, z, 0, 0, 0, Math.round(10 + 50 * force));
      this.effects?.emit("leaf", x, foot + Math.min(4.5, size * 0.5), z, 0, 0, 0, Math.round(20 * force));
      if (hold === Infinity) return;
    }
    const wear = cell.wear[i]! + WEAR * (energy / hold) * (1 - cell.wear[i]!);
    cell.wear[i] = wear;
    cell.leanX[i] = nx;
    cell.leanZ[i] = nz;
    this.view?.lean(cell.id, i, nx, nz, wear * LEAN);
  }

  private count(cell: Cell, i: number, stage: Stage) {
    if (cell.stage[i] === 0) this.broken++;
    cell.stage[i] = stage;
    this.report();
  }

  private breakPanes(cell: Cell, i: number, vx: number, vz: number) {
    this.count(cell, i, 1);
    const at = i * PLACE_SIZE;
    const { places } = cell.props;
    const heading = places[at + 3]!;
    const x = places[at]! + cell.x;
    const z = places[at + 2]! + cell.z;
    // Along the back wall, pane by pane, and the end one.
    for (let k = 0; k < 7; k++) {
      const side = k < 6 ? -1.5 + k * 0.6 : -1.8;
      const back = k < 6 ? 0.62 : 0;
      this.effects?.emit(
        "glass",
        x + Math.cos(heading) * side + Math.sin(heading) * back,
        places[at + 1]! + 0.6 + (k % 3) * 0.55,
        z - Math.sin(heading) * side + Math.cos(heading) * back,
        vx * 0.25,
        0.6,
        vz * 0.25,
        34,
      );
    }
    this.view?.hidePanes(cell.id, i, true);
    this.effects?.sound("glass", 9_000, x, z);
  }

  /** Street furniture leaves its place, whole or in pieces. `after` is the speed the car keeps towards (nx, nz). */
  private tear(
    cell: Cell,
    i: number,
    kind: PropKind,
    into: readonly Fragment[] | undefined,
    nx: number,
    nz: number,
    after: number,
    speed: number,
  ) {
    const { places, variants, kinds } = cell.props;
    const at = i * PLACE_SIZE;
    const x = places[at]! + cell.x;
    const y = places[at + 1]!;
    const z = places[at + 2]! + cell.z;
    const heading = places[at + 3]!;
    for (const { bit, count, at: height } of kind.bits) {
      this.effects?.emit(bit, x, y + height, z, nx * speed * 0.3, 1.2 + speed * 0.06, nz * speed * 0.3, count);
    }
    if (kind.leak) {
      const leak = this.leaks.reduce((least, other) => (other.left < least.left ? other : least));
      leak.cell = cell.id;
      leak.x = x;
      leak.y = y + 0.08;
      leak.z = z;
      leak.left = kind.leak;
    }
    if (PROP_KINDS[kinds[i]!] === "signal") this.effects?.signal(cell.id, variants[i]!);
    this.ground.setGone(cell.id, i, true);

    if (kind.bends !== undefined && speed < kind.bends) {
      this.count(cell, i, 2);
      cell.leanX[i] = nx;
      cell.leanZ[i] = nz;
      this.view?.setDark(cell.id, i, true);
      this.view?.lean(cell.id, i, nx, nz, BENT);
      return;
    }
    this.count(cell, i, 3);
    this.view?.hide(cell.id, i, true);
    if (kind.stump && (kind.hold > 0 || into)) this.place(kind.stump, cell, i, x, y, z, heading, 1);
    if (into) for (const fragment of into) this.scatter(fragment, cell, i, x, y, z, heading, nx, nz, after);
    else {
      const slot = this.place(kind.whole, cell, i, x, y, z, heading, 1);
      if (kind.post) this.topple(slot, nx, nz, after, kind.height * 0.47);
      else if (kind.hold > 0)
        this.launch(
          slot,
          nx * after * 0.8,
          0.4 + after * 0.05,
          nz * after * 0.8,
          nz * after * 0.25,
          0,
          -nx * after * 0.25,
        );
    }
    if (kind.spill) for (const fragment of kind.spill) this.scatter(fragment, cell, i, x, y, z, heading, nx, nz, after);
  }

  /** A thin tree snaps. */
  private fell(cell: Cell, i: number, height: number, nx: number, nz: number, after: number, speed: number) {
    const { places } = cell.props;
    const at = i * PLACE_SIZE;
    const x = places[at]! + cell.x;
    const y = places[at + 1]!;
    const z = places[at + 2]! + cell.z;
    this.effects?.emit("splinter", x, y + 0.4, z, nx * speed * 0.35, 1.5, nz * speed * 0.35, 34);
    this.effects?.emit("bark", x, y + 0.5, z, nx * speed * 0.2, 1, nz * speed * 0.2, 14);
    this.effects?.emit("leaf", x, y + height * 0.72, z, 0, 0.3, 0, 90);
    this.ground.setGone(cell.id, i, true);
    this.count(cell, i, 3);
    this.view?.hide(cell.id, i, true);
    this.place(STUMP, cell, i, x, y, z, 0, trunkRadius(height));
    const slot = this.place(TREES[treeSize(height)]!, cell, i, x, y, z, 0, 1, treeMass(height));
    this.topple(slot, nx, nz, after, height * 0.5);
  }

  /** Sends a post on its way: standing up with the car at first, its top falling ahead or, at speed, its foot kicked away. */
  private topple(slot: number, nx: number, nz: number, speed: number, middle: number) {
    const rate = speed > KICK ? (KICK - speed) * 0.16 : TIPPING + speed * 0.05;
    this.launch(
      slot,
      nx * (speed * 1.04 + rate * middle * 0.5),
      speed > KICK ? 2 + speed * 0.07 : 0.3,
      nz * (speed * 1.04 + rate * middle * 0.5),
      nz * rate,
      0,
      -nx * rate,
    );
  }

  private scatter(
    { piece, at, yaw = 0, burst = 0 }: Fragment,
    cell: Cell,
    prop: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    nx: number,
    nz: number,
    speed: number,
  ) {
    const [ax, ay, az] = at ?? [0, 0, 0];
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    const slot = this.place(
      piece,
      cell,
      prop,
      x + cos * ax + sin * az,
      y + ay,
      z - sin * ax + cos * az,
      heading + yaw,
      1,
    );
    // Away from the middle, by where its weight is.
    const {
      at: [sx, , sz],
    } = piece.shapes[0]!;
    const own = heading + yaw;
    let ox = cos * ax + sin * az + Math.cos(own) * sx + Math.sin(own) * sz;
    let oz = -sin * ax + cos * az - Math.sin(own) * sx + Math.cos(own) * sz;
    const away = Math.hypot(ox, oz) || 1;
    ox *= (burst * (1 + speed * 0.09)) / away;
    oz *= (burst * (1 + speed * 0.09)) / away;
    const wild = () => (Math.random() - 0.5) * (1 + speed * 0.25);
    this.launch(
      slot,
      nx * speed * 0.75 + ox,
      0.6 + burst * 0.7 + speed * 0.05,
      nz * speed * 0.75 + oz,
      wild() + nz * speed * 0.15,
      wild(),
      wild() - nx * speed * 0.15,
    );
  }

  // ---------- pieces ----------

  /** Takes a piece from the stock. @returns its slot. */
  private place(
    kind: PieceKind,
    cell: Cell,
    prop: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    size: number,
    mass = kind.mass,
  ): number {
    const slot = this.findPiece(x, z);
    const piece = this.pieces[slot]!;
    piece.used = true;
    this.used++;
    piece.kind = kind;
    piece.cell = cell.id;
    piece.prop = prop;
    piece.mass = mass;
    piece.born = this.clock;
    piece.held = 0;
    piece.now[0] = x;
    piece.now[1] = y;
    piece.now[2] = z;
    piece.now[3] = piece.now[5] = 0;
    piece.now[4] = Math.sin(heading / 2);
    piece.now[6] = Math.cos(heading / 2);
    piece.before.set(piece.now);
    this.show(slot, piece, cell, size);
    if (kind.shapes.length > 0) this.embody(slot, piece);
    return slot;
  }

  private show(slot: number, piece: Piece, cell: Cell, size = 1) {
    const { view } = this;
    if (!view) return;
    const { places } = cell.props;
    if (piece.kind === STUMP) size = trunkRadius(places[piece.prop * PLACE_SIZE + 4]!);
    const whole = kindOf(cell.props.kinds[piece.prop]!)?.whole === piece.kind && piece.kind.model !== "terrace_table";
    if (whole || piece.kind.model === "tree")
      view.showWhole(slot, piece.cell, piece.prop, places[piece.prop * PLACE_SIZE + 3]!);
    else view.showPiece(slot, piece.kind.model, piece.cell, piece.prop, size);
    this.draw(slot, piece, 1);
  }

  private launch(slot: number, vx: number, vy: number, vz: number, wx: number, wy: number, wz: number) {
    const { body } = this.pieces[slot]!;
    if (body < 0) return;
    const { rigid } = this.bodies[body]!;
    const speed = Math.hypot(vx, vz);
    const slip = speed < 1 ? 0 : (this.side * (SLIP[0] + SLIP[1] * speed)) / speed;
    this.push.x = vx + vz * slip;
    this.push.y = vy;
    this.push.z = vz - vx * slip;
    rigid.setLinvel(this.push, true);
    this.spin.x = wx;
    this.spin.y = wy;
    this.spin.z = wz;
    rigid.setAngvel(this.spin, true);
  }

  /** A free slot, or that of the piece that is missed least: small, long there, and out of sight if there is one. */
  private findPiece(x: number, z: number): number {
    let best = 0;
    let worst = -Infinity;
    for (let i = 0; i < PIECES; i++) {
      const piece = this.pieces[i]!;
      if (!piece.used) return i;
      const away = Math.hypot(piece.now[0]! - x, piece.now[2]! - z) > UNSEEN;
      const score = (away ? 2000 : 0) + (piece.kind.small ? 1000 : 0) + Math.min(900, this.clock - piece.born);
      if (score <= worst) continue;
      worst = score;
      best = i;
    }
    this.discard(best);
    return best;
  }

  /** Lets a piece move. Without a body to spare, one that lies still far away gives up its own. */
  private embody(slot: number, piece: Piece) {
    let body = -1;
    let furthest = -1;
    for (let i = 0; i < BODIES; i++) {
      const holder = this.bodies[i]!.piece;
      if (holder < 0) {
        body = i;
        break;
      }
      const { now, moving, kind } = this.pieces[holder]!;
      const distance =
        Math.hypot(now[0]! - piece.now[0]!, now[2]! - piece.now[2]!) + (moving ? 0 : 1000) + (kind.small ? 100 : 0);
      if (distance <= furthest) continue;
      furthest = distance;
      body = i;
    }
    const slotOf = this.bodies[body]!;
    if (slotOf.piece >= 0) this.freeze(this.pieces[slotOf.piece]!);
    slotOf.piece = slot;
    piece.body = body;
    piece.moving = true;
    const { rigid, colliders } = slotOf;
    const { now, kind, mass } = piece;
    const shapes = this.shapes.get(kind)!;
    let volume = 0;
    for (const shape of kind.shapes) volume += sizeOf(shape);
    for (let k = 0; k < 2; k++) {
      const collider = colliders[k]!;
      const shape = kind.shapes[k];
      if (!shape) {
        collider.setMass(0);
        collider.setCollisionGroups(NO_COLLISION);
        continue;
      }
      collider.setShape(shapes[k]!);
      collider.setMass((mass * sizeOf(shape)) / volume);
      this.at.x = shape.at[0];
      this.at.y = shape.at[1];
      this.at.z = shape.at[2];
      collider.setTranslationWrtParent(this.at);
      collider.setCollisionGroups(GROUPS.debris);
    }
    rigid.setEnabled(true);
    this.at.x = now[0]!;
    // Clear of the ground it stood in.
    this.at.y = now[1]! + 0.02;
    this.at.z = now[2]!;
    rigid.setTranslation(this.at, true);
    this.turn.x = now[3]!;
    this.turn.y = now[4]!;
    this.turn.z = now[5]!;
    this.turn.w = now[6]!;
    rigid.setRotation(this.turn, true);
    rigid.setLinearDamping(DAMPING.linear);
    rigid.setAngularDamping(DAMPING.angular);
    this.push.x = this.push.y = this.push.z = 0;
    rigid.setLinvel(this.push, true);
    rigid.setAngvel(this.push, true);
  }

  /** Takes the body from a piece, which stays where it is as something to look at. */
  private freeze(piece: Piece) {
    if (piece.body < 0) return;
    const slot = this.bodies[piece.body]!;
    slot.rigid.setEnabled(false);
    for (const collider of slot.colliders) collider.setCollisionGroups(NO_COLLISION);
    slot.piece = -1;
    if (piece.moving) {
      // Caught in the air: down it goes.
      const floor = this.groundHeight(piece.now[0]!, piece.now[2]!, piece.now[1]!);
      if (piece.now[1]! > floor + 1) piece.now[1] = floor + 0.1;
      piece.before.set(piece.now);
      this.stirred = true;
    }
    piece.body = -1;
    piece.moving = false;
  }

  private discard(slot: number) {
    const piece = this.pieces[slot]!;
    piece.moving = false;
    this.freeze(piece);
    piece.used = false;
    this.used--;
    this.view?.clear(slot);
  }

  // ---------- every step and every frame ----------

  /** After the physics step. (x, z) is where the player is. */
  afterStep(dt: number, x: number, z: number) {
    this.clock += dt;
    this.effects?.advance(dt);
    if (this.used === 0) return;
    this.spurt(dt);
    for (const { rigid, piece: slot } of this.bodies) {
      if (slot < 0) continue;
      const piece = this.pieces[slot]!;
      const asleep = rigid.isSleeping();
      if (asleep && !piece.moving) continue;
      this.stirred = true;
      const { now, before } = piece;
      before.set(now);
      piece.moving = !asleep;
      if (asleep) continue;
      rigid.translation(this.at);
      rigid.rotation(this.turn);
      now[0] = this.at.x;
      now[1] = this.at.y;
      now[2] = this.at.z;
      now[3] = this.turn.x;
      now[4] = this.turn.y;
      now[5] = this.turn.z;
      now[6] = this.turn.w;
    }
    this.sinceLook += dt;
    if (this.sinceLook < LOOK) return;
    this.sinceLook = 0;
    this.look(x, z);
  }

  /** Rids the car of a piece caught in front of it or on top. */
  private shake(piece: Piece, rigid: RapierModule.RigidBody) {
    const { car } = this;
    const speed = Math.hypot(car.vx, car.vz);
    rigid.linvel(this.push);
    const dx = piece.now[0]! - car.x;
    const dz = piece.now[2]! - car.z;
    const along = speed > 5 && Math.hypot(this.push.x - car.vx, this.push.z - car.vz) < 2.5 && Math.hypot(dx, dz) < 4.5;
    piece.held = along ? piece.held + 1 : 0;
    if (piece.held < HELD) return;
    piece.held = 0;
    const fx = car.vx / speed;
    const fz = car.vz / speed;
    const off = dx * fz - dz * fx;
    const away = (Math.abs(off) > 0.05 ? Math.sign(off) : Math.random() < 0.5 ? 1 : -1) * (3.2 + Math.random());
    this.push.x = car.vx * 0.85 + fz * away;
    this.push.y = 2.4 + Math.random();
    this.push.z = car.vz * 0.85 - fx * away;
    rigid.setLinvel(this.push, true);
    this.spin.x = fx * away * 1.6;
    this.spin.y = away;
    this.spin.z = fz * away * 1.6;
    rigid.setAngvel(this.spin, true);
  }

  private spurt(dt: number) {
    this.sinceSpurt += dt;
    if (this.sinceSpurt < SPURT) return;
    for (const leak of this.leaks) {
      if (leak.left <= 0) continue;
      leak.left -= this.sinceSpurt;
      // The pressure drops towards the end.
      const speed = 6.5 * Math.min(1, 0.25 + leak.left / 12);
      this.effects?.emit("water", leak.x, leak.y, leak.z, 0, speed, 0, DROPS);
    }
    this.sinceSpurt = 0;
  }

  /** Bodies are for pieces near the player: there is no ground to lie on far away. */
  private look(x: number, z: number) {
    let spare = 0;
    for (const { piece } of this.bodies) if (piece < 0) spare++;
    for (let i = 0; i < PIECES; i++) {
      const piece = this.pieces[i]!;
      if (!piece.used || piece.kind.shapes.length === 0) continue;
      const distance = Math.hypot(piece.now[0]! - x, piece.now[2]! - z);
      if (piece.body >= 0) {
        const { rigid } = this.bodies[piece.body]!;
        if (distance > FAR || piece.now[1]! < this.groundHeight(piece.now[0]!, piece.now[2]!, piece.now[1]!) - 4)
          this.freeze(piece);
        else if (piece.moving) {
          const tired = this.clock - piece.born > RESTLESS;
          rigid.setLinearDamping(tired ? HEAVY_DAMPING.linear : DAMPING.linear);
          rigid.setAngularDamping(tired ? HEAVY_DAMPING.angular : DAMPING.angular);
          if (piece.mass < TUMBLES) this.shake(piece, rigid);
        }
      } else if (distance < NEAR && spare > 0) {
        spare--;
        this.embody(i, piece);
        this.bodies[piece.body]!.rigid.sleep();
      }
    }
  }

  /** Shows the pieces that move, `t` of the way from the last step but one to the last. */
  publish(t: number) {
    if (!this.stirred) return;
    this.stirred = false;
    for (let i = 0; i < PIECES; i++) {
      const piece = this.pieces[i]!;
      if (piece.used && piece.kind.shapes.length > 0) this.draw(i, piece, t);
    }
  }

  private draw(slot: number, { now, before }: Piece, t: number) {
    const mix = (k: number) => before[k]! + (now[k]! - before[k]!) * t;
    const sign = before[3]! * now[3]! + before[4]! * now[4]! + before[5]! * now[5]! + before[6]! * now[6]! < 0 ? -1 : 1;
    const turn = (k: number) => before[k]! * (1 - t) * sign + now[k]! * t;
    const x = turn(3);
    const y = turn(4);
    const z = turn(5);
    const w = turn(6);
    const k = 1 / (Math.hypot(x, y, z, w) || 1);
    this.view?.move(slot, mix(0), mix(1), mix(2), x * k, y * k, z * k, w * k);
  }

  /** How many pieces move right now. */
  get moving(): number {
    let count = 0;
    for (const { piece } of this.bodies) if (piece >= 0 && this.pieces[piece]!.moving) count++;
    return count;
  }

  /** Where the pieces are, for tests. */
  *[Symbol.iterator](): Generator<{ model: string; x: number; y: number; z: number; moving: boolean; body: boolean }> {
    for (const { used, kind, now, moving, body } of this.pieces) {
      if (used) yield { model: kind.model, x: now[0]!, y: now[1]!, z: now[2]!, moving, body: body >= 0 };
    }
  }
}

const sizeOf = ({ half: [x, y, z] }: PieceKind["shapes"][number]) => x * y * z;
