import { CAR, CELL, type CellId, type TrafficCar } from "../contracts";
import { runtime, whereabouts } from "../state";
import { onRestoreStreet } from "../destruction/restore";
import { worldClock } from "../multiplayer/world";
import { syncTraffic } from "./sync";
import { cells, groundHeight, useCells } from "../world/cells";
import { type Network, Yield } from "./network";
import { Road, RoadMask, SightMask } from "./raster";
import type { Order } from "./worker";

export interface Traffic {
  /** Advances every car; call it once per physics step. */
  step(dt: number): void;
  /** Hands the car to the physics: its pose is no longer written here and the others drive around it as it stands. */
  suspend(slot: number): void;
  /**
   * Takes it back. `knock` is the largest change of speed of the crash, in m/s; after a mere brush the car drives on at
   * once. A light one keeps the driver there for some seconds; from `WRECKING` on the car is broken. One that cannot get back
   * to its lane stays put and vanishes out of sight.
   */
  release(slot: number, knock?: number): void;
  dispose(): void;
}

const POOL = 28;
const NEAREST = 60;
const FARTHEST = 220;
/** Down a long open road a car comes into sight here, a few pixels high, and goes a little farther out. */
const HORIZON = 320;
/** The drone sees everything this close to the middle of its picture, as a cosine: 55 degrees to each side. */
const AIR_VIEW = 0.57;
/** From this high up buildings hide nothing, metres. */
const ABOVE_ROOFS = 15;
const HALF_LENGTH = CAR.length / 2;
const AXLE = CAR.wheelbase / 2;
/** Edges planned beyond the current one. */
const AHEAD = 4;

/** For the player, for the body of every car and its way round another, and for forty parked cars out of their bays. */
const OBSTACLES = 4 + POOL * 23 + 40 * 3;
/** Owners of obstacles that are not a car of the pool. */
const Player = -1;
const Parked = -2;

const Off = 0;
const Driving = 1;
const Held = 2;
const Loose = 3;

const GREEN = 26;
const AMBER = 3;
const CLEARING = 2;
/** Red for cars at a signal that only protects a zebra. */
const WALK = 14;
const PHASES = ["green", "amber", "red", "off"] as const;
const Red = 2;
/** Out of work: whoever comes gives way as if there were no signal. */
const Out = 3;

const COMFORT = 1.9;
const HARDEST = 8.5;
/** What a driver counts on to get across, in m/s², and the share of that time that has to be free. */
const PULL_AWAY = 1.4;
const GAP = 0.75;
const LEFT_TURN = 0.55;
/** Seconds at a junction after which a driver stops giving way. */
const PATIENCE = 4;
/** Seconds after which the others stop and let that driver go. */
const OVERDUE = 5;
/** Seconds without moving after which a car may be recycled out of sight. */
const STUCK = 14;
/** Knocks in m/s: less than the first is a brush or a false alarm, and from the second on the car is broken. */
const FELT = 1;
const WRECKING = 5.5;
/** Seconds that a driver stands with the hazard lights on after a lighter one. */
const SHAKEN = [6, 12] as const;
/** Seconds that a car stands there before it may vanish out of sight: one that could not drive on, and a broken one. */
const ABANDONED = 20;
const WRECK_STAYS = 60;
/** With more broken cars than this the oldest may go sooner, so that enough of the pool keeps driving. */
const WRECKS = 6;
/** Metres kept free behind a broken-down car, to steer round it. */
const STEERING_ROOM = 6.5;
/** Ways round it: metres to swing out over and metres aside, to the right positive. The first that fits is taken. */
const SWING_OVER = [12, 9, 6.5, 5];
const SWING_ASIDE = [-1.2, 1.2, -1.8, 1.8, -2.4, 2.4, -3, 3, -3.6];
/** Speed on the way round, in m/s. */
const SWING_SPEED = 4.5;
const BODY = 0.95;
/** Metres between the heights of two things that do not meet: one is on a bridge. */
const LEVEL = 3;
const REACH = 1.12;
/** Metres beside its lane and radians across it from which a car still gets back by itself. */
const ASTRAY = 2.5;
const ASKEW = 0.5;

/** Seconds and least metres that moving over to the next lane takes. */
const SHIFT_TIME = 3.6;
const SHIFT_LENGTH = 15;
/** Seconds a driver stays in a lane before moving over again. */
const SETTLE = 5;
/** Below this speed, in m/s, lanes are queues, and one may move past the other on either side. */
const QUEUE = 4;
/** Turning inside a roundabout, in radians: when the inner lane moves out, and when everyone has to leave. */
const RING_OUT = 2.4;
const RING_LAST = 4.2;

const PAINTS = [
  "#e9eae8", "#e9eae8", "#dfe0de", "#8b9094", "#a9adb0", "#5d6266", "#17191b", "#24272a", "#1f3a5f", "#2c4f7c",
  "#7a1c1a", "#a3211c", "#5c6b55", "#b9a98a",
];

const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export class Simulation {
  /** Buildings of the loaded cells. */
  readonly sights = new Map<CellId, Uint8Array>();
  readonly sight = new SightMask((id) => this.sights.get(id));
  /** Carriageways of the loaded cells. */
  readonly roads = new Map<CellId, Uint8Array>();
  readonly road = new RoadMask((id) => this.roads.get(id));
  /** Null until the first one is built. */
  net: Network | null = null;
  phases = new Uint8Array(0);
  /** Signals that have been knocked down, by their index in their cell, and the groups they put out of work. */
  private readonly fallen = new Map<CellId, Set<number>>();
  private dark = new Uint8Array(0);
  private amberLeft = new Float32Array(0);
  private readonly cars: TrafficCar[] = [];

  private readonly state = new Uint8Array(POOL);
  private readonly edge = new Int32Array(POOL).fill(-1);
  private readonly previous = new Int32Array(POOL).fill(-1);
  private readonly route = new Int32Array(POOL * AHEAD).fill(-1);
  /** Turning inside the roundabout, in radians, up to the end of the plan. */
  private readonly circled = new Float32Array(POOL);
  /** Distance of the car's centre along its edge. */
  private readonly s = new Float64Array(POOL);
  private readonly v = new Float64Array(POOL);
  private readonly acc = new Float64Array(POOL);
  /** Movement granted but not entered, and the one the car is still on with any part of its body. */
  private readonly granted = new Int32Array(POOL).fill(-1);
  private readonly occupied = new Int32Array(POOL).fill(-1);
  private readonly waiting = new Float32Array(POOL);
  private readonly still = new Float32Array(POOL);
  private readonly atRed = new Uint8Array(POOL);
  /** Its way through the junction ends in a full street or at the player, so nobody needs to give way to it. */
  private readonly noRoom = new Uint8Array(POOL);
  private readonly eager = new Float32Array(POOL);
  private readonly headway = new Float32Array(POOL);
  /** Offset from the lane left over from a collision, fading out. */
  private readonly driftX = new Float32Array(POOL);
  private readonly driftZ = new Float32Array(POOL);

  /** Movement out of a lane beside it that the driver wants to take, -1 when its own lane will do. */
  private readonly aim = new Int32Array(POOL).fill(-1);
  /** Moving over: metres to the right of the new lane where it began, metres driven since and metres it takes. */
  private readonly offset = new Float32Array(POOL);
  private readonly shifted = new Float32Array(POOL);
  private readonly span = new Float32Array(POOL);
  /** Lane it is leaving, while it still fills it, and the distance along it. */
  private readonly ghost = new Int32Array(POOL).fill(-1);
  private readonly ghostS = new Float64Array(POOL);
  private readonly settled = new Float64Array(POOL);
  /** Heading left over from a crash, fading out as the car drives. */
  private readonly twist = new Float32Array(POOL);

  /** When the crash was and when its driver tries to go on. */
  private readonly crashed = new Float64Array(POOL);
  private readonly resumes = new Float64Array(POOL);
  /** Whether a car that will not move by itself is in the way, and metres to it. */
  private readonly blocked = new Uint8Array(POOL);
  private readonly blockedAt = new Float32Array(POOL);
  /** Way round it: metres aside, 0 when there is none, metres driven, metres to swing out or back, and in between. */
  private readonly swing = new Float32Array(POOL);
  private readonly swung = new Float32Array(POOL);
  private readonly swingOver = new Float32Array(POOL);
  private readonly swingHold = new Float32Array(POOL);

  /** Everything that is not on a lane: the player, on wheels and on foot, crashed cars and those on their way round one. */
  private readonly ox = new Float64Array(OBSTACLES);
  private readonly oz = new Float64Array(OBSTACLES);
  private readonly oy = new Float64Array(OBSTACLES);
  private readonly ovx = new Float64Array(OBSTACLES);
  private readonly ovz = new Float64Array(OBSTACLES);
  private readonly or = new Float64Array(OBSTACLES);
  /** Slot of the car it belongs to, `Player` or `Parked`. */
  private readonly owner = new Int32Array(OBSTACLES);
  private obstacles = 0;
  /** Zebra the player walks on or is about to, -1 for none. */
  private zebra = -1;

  /** The player has moved to another place and the streets there are still empty. */
  private deserted = false;
  private jumped = false;
  private clock = 0;
  private tick = 0;
  private playerX = Infinity;
  private playerZ = Infinity;
  // Results of `locate`, `follow` and `project`, kept here so none of them allocates.
  private px = 0;
  private py = 0;
  private pz = 0;
  private dx = 0;
  private dz = 0;
  private pull = 0;
  private along = 0;
  private aside = 0;
  private readonly swingX = new Float64Array(64);
  private readonly swingZ = new Float64Array(64);

  constructor(
    private readonly height: (x: number, z: number) => number,
    private random: number,
  ) {
    runtime.traffic.length = 0;
    for (let i = 0; i < POOL; i++) {
      const car: TrafficCar = {
        active: false, x: 0, y: 0, z: 0, heading: 0, pitch: 0, speed: 0, spin: 0, steer: 0,
        braking: false, indicator: 0, hazards: false, broken: false, serial: 0, paint: PAINTS[0]!,
      };
      this.cars.push(car);
      runtime.traffic.push(car);
    }
  }

  step(dt: number) {
    const { net } = this;
    if (!net) return;
    const parts = Math.max(1, Math.ceil(Math.min(dt, 0.2) / 0.034));
    for (let k = 0; k < parts; k++) this.advance(net, Math.min(dt, 0.2) / parts);
  }

  suspend(slot: number) {
    if (!this.cars[slot]?.active) return;
    this.state[slot] = Held;
    this.granted[slot] = -1;
    this.occupied[slot] = -1;
    this.ghost[slot] = -1;
    this.offset[slot] = 0;
    this.swing[slot] = 0;
  }

  release(slot: number, knock = 0) {
    if (this.state[slot] !== Held) return;
    this.state[slot] = Loose;
    const c = this.cars[slot]!;
    if (knock >= FELT) {
      c.hazards = true;
      c.broken ||= knock >= WRECKING;
      c.indicator = 0;
      this.crashed[slot] = this.clock;
      this.resumes[slot] = this.clock + SHAKEN[0] + this.rand() * (SHAKEN[1] - SHAKEN[0]);
    } else if (!c.hazards) this.crashed[slot] = this.resumes[slot] = this.clock;
    // Whoever does not drive on right now stands.
    if (c.hazards) c.speed = 0;
    if (c.broken) c.braking = false;
    const id = this.edge[slot]!;
    if (!this.net || id < 0) return;
    // Where it is now, for those who want to enter its lane.
    const off = this.project(this.net, id, c.x, c.z, 0, this.net.length[id]!);
    if (off < 2) this.s[slot] = this.along;
    else if (c.broken) this.edge[slot] = -1;
  }

  /** Clears away every car that has stopped after a crash and mends all signals. */
  restore() {
    this.mendSignals();
    for (let i = 0; i < POOL; i++) if (this.state[i] === Loose || this.state[i] === Held) this.remove(i);
  }

  /** Changes to the network of another set of cells. Every car stays exactly where it is. */
  adopt(net: Network) {
    const first = this.net === null;
    this.net = net;
    this.phases = new Uint8Array(net.signalGroup.length);
    this.amberLeft = new Float32Array(net.signalGroup.length);
    this.darken(net);
    this.updateSignals(net);
    if (first) {
      this.deserted = true;
      return;
    }
    const now = (id: number) => (id < 0 ? -1 : net.carried[id]!);
    for (let i = 0; i < POOL; i++) {
      if (this.state[i] === Off) continue;
      this.previous[i] = now(this.previous[i]!);
      this.granted[i] = now(this.granted[i]!);
      this.occupied[i] = now(this.occupied[i]!);
      this.aim[i] = now(this.aim[i]!);
      this.ghost[i] = now(this.ghost[i]!);
      this.edge[i] = now(this.edge[i]!);
      const plan = i * AHEAD;
      for (let k = 0; k < AHEAD; k++)
        this.route[plan + k] = k > 0 && this.route[plan + k - 1]! < 0 ? -1 : now(this.route[plan + k]!);
      if (this.edge[i]! < 0) this.resettle(net, i);
      if (this.state[i] === Driving) this.plan(net, i);
    }
  }

  followTraffic(cars: readonly TrafficCar[], elapsed: number) {
    if (this.net) this.updateSignals(this.net);
    for (let i = 0; i < POOL; i++) {
      if (this.state[i] === Held) continue;
      const car = this.cars[i]!;
      Object.assign(car, cars[i]!);
      const distance = car.speed * elapsed;
      car.x -= Math.sin(car.heading) * distance;
      car.z -= Math.cos(car.heading) * distance;
      car.spin += distance / CAR.wheelRadius;
    }
  }

  /** Restore lane ownership after following another player's traffic. */
  takeOver() {
    if (!this.net) return;
    for (let i = 0; i < POOL; i++) {
      const c = this.cars[i]!;
      if (!c.active) {
        this.remove(i);
        continue;
      }
      this.state[i] = c.hazards ? Loose : Driving;
      this.v[i] = Math.max(0, c.speed);
      this.eager[i] = 1;
      this.headway[i] = 1.3;
      this.crashed[i] = this.clock;
      this.resumes[i] = this.clock + SHAKEN[0];
      this.resettle(this.net, i);
    }
  }

  updateLights() {
    if (this.net) this.updateSignals(this.net);
  }

  remoteImpact(slot: number, car: TrafficCar, knock: number) {
    if (slot < 0 || slot >= POOL || this.cars[slot]!.serial !== car.serial || !this.cars[slot]!.active) return;
    this.suspend(slot);
    Object.assign(this.cars[slot]!, car);
    this.release(slot, knock);
  }

  private rand(): number {
    this.random = (this.random + 0x6d2b79f5) | 0;
    let t = Math.imul(this.random ^ (this.random >>> 15), 1 | this.random);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private advance(net: Network, h: number) {
    this.clock += h;
    this.tick++;
    this.updateSignals(net);
    this.observe(net);
    for (let i = 0; i < POOL; i++) if (this.state[i] === Driving) this.acc[i] = this.decide(net, i, h);
    for (let i = 0; i < POOL; i++) {
      if (this.state[i] === Driving) {
        this.move(net, i, h);
        if ((this.tick + i) % 8 === 0) {
          this.chooseLane(net, i);
          this.goRound(net, i);
        }
      } else if (this.state[i] === Loose && !this.cars[i]!.broken && this.clock >= this.resumes[i]!) this.rejoin(net, i);
    }
    // In this order a slot rests for a step between two cars, so nobody mistakes the change for a jump.
    this.spawn(net, this.deserted ? 3000 : 6, this.deserted);
    this.deserted = this.jumped;
    if (this.jumped) this.abandon();
    else this.recycle(net, this.tick % POOL);
  }

  // ---------- signals ----------

  /** Knocks a signal down or puts it back. Until all of them stand, the signals of its junction are out of work. */
  breakSignal(cell: CellId, index: number, broken: boolean) {
    let there = this.fallen.get(cell);
    if (!there) this.fallen.set(cell, (there = new Set()));
    if (broken) there.add(index);
    else there.delete(index);
    if (this.net) this.darken(this.net);
  }

  mendSignals(cell?: CellId) {
    if (cell === undefined) this.fallen.clear();
    else this.fallen.delete(cell);
    if (this.net) this.darken(this.net);
  }

  private darken({ signalGroup, groupPhases, signalsOf }: Network) {
    this.dark = new Uint8Array(groupPhases.length);
    for (const [cell, indices] of this.fallen) {
      const first = signalsOf.get(cell);
      if (first !== undefined) for (const index of indices) this.dark[signalGroup[first + index]!] = 1;
    }
  }

  /** What a signal shows. Those left standing beside a fallen one flash amber. */
  shows(cell: CellId, index: number): (typeof PHASES)[number] {
    const first = this.net?.signalsOf.get(cell);
    const phase = first === undefined ? Red : this.phases[first + index]!;
    if (phase !== Out) return PHASES[phase]!;
    return this.fallen.get(cell)?.has(index) || worldClock() % 1000 > 500 ? "off" : "amber";
  }

  private updateSignals({ signalGroup, signalPhase, groupPhases, groupStart }: Network) {
    const clock = worldClock() / 1000;
    for (let i = 0; i < signalGroup.length; i++) {
      const group = signalGroup[i]!;
      const phases = groupPhases[group]!;
      const share = GREEN + AMBER + CLEARING;
      const cycle = phases > 1 ? phases * share : share + WALK;
      const t = (clock + groupStart[group]! + (phases - signalPhase[i]!) * share) % cycle;
      this.phases[i] = this.dark[group] ? Out : t < GREEN ? 0 : t < GREEN + AMBER ? 1 : Red;
      this.amberLeft[i] = GREEN + AMBER - t;
    }
  }

  // ---------- surroundings ----------

  private addObstacle(x: number, y: number, z: number, vx: number, vz: number, r: number, owner = Player) {
    if (this.obstacles === OBSTACLES) return;
    const k = this.obstacles++;
    this.owner[k] = owner;
    this.oy[k] = y;
    this.ox[k] = x;
    this.oz[k] = z;
    this.ovx[k] = vx;
    this.ovz[k] = vz;
    this.or[k] = r;
  }

  private addCar(x: number, y: number, z: number, fx: number, fz: number, speed: number, owner = Player) {
    for (let k = -1; k <= 1; k++)
      this.addObstacle(x + fx * k * 1.15, y, z + fz * k * 1.15, fx * speed, fz * speed, BODY, owner);
  }

  /** A car on its way round another, and the stretch it still needs: nobody else goes there. */
  private addSwing(net: Network, i: number) {
    const c = this.cars[i]!;
    this.addCar(c.x, c.y, c.z, -Math.sin(c.heading), -Math.cos(c.heading), c.speed, i);
    const end = this.swingOver[i]! * 2 + this.swingHold[i]!;
    for (let d = this.swung[i]! + 2; d < end; d += 2.4) {
      const aside = this.asideAt(i, d);
      if (Math.abs(aside) < 0.8) continue;
      this.locate(net, i, this.s[i]! + AXLE + d - this.swung[i]!);
      this.addObstacle(this.px - this.dz * aside, this.py, this.pz + this.dx * aside, 0, 0, BODY, i);
    }
  }

  private observe(net: Network) {
    const { zebras } = net;
    const { car, person, mode } = runtime;
    this.obstacles = 0;
    const q = car.quaternion;
    const fx = -2 * (q[0] * q[2] + q[3] * q[1]);
    const fz = -1 + 2 * (q[0] * q[0] + q[1] * q[1]);
    this.addCar(car.position[0], car.position[1], car.position[2], fx, fz, car.speed);
    this.zebra = -1;
    // While the drone flies, whoever steers it waits below.
    if (mode === "foot" || (mode === "fly" && person.visible)) {
      const x = person.position[0];
      const z = person.position[2];
      this.addObstacle(x, person.position[1], z, -Math.sin(person.heading) * person.speed, -Math.cos(person.heading) * person.speed, 0.45);
      for (let i = 0; i < zebras.length; i++) {
        const c = zebras[i]!;
        const sin = Math.sin(c.heading);
        const cos = Math.cos(c.heading);
        const walked = Math.abs((x - c.x) * sin + (z - c.z) * cos);
        const aside = Math.abs((x - c.x) * cos - (z - c.z) * sin);
        if (walked < c.length / 2 + 0.8 && aside < c.width / 2 + 0.4) this.zebra = i;
      }
    }
    for (let i = 0; i < POOL; i++) {
      if (this.state[i] === Driving && this.swing[i] !== 0) this.addSwing(net, i);
      if (this.state[i] !== Held && this.state[i] !== Loose) continue;
      const c = this.cars[i]!;
      this.addCar(c.x, c.y, c.z, -Math.sin(c.heading), -Math.cos(c.heading), c.speed, i);
    }
    for (const { x, z, heading } of runtime.displaced)
      if (Math.abs(x - this.playerX) < FARTHEST && Math.abs(z - this.playerZ) < FARTHEST)
        this.addCar(x, this.height(x, z), z, -Math.sin(heading), -Math.cos(heading), 0, Parked);
    const at = whereabouts();
    this.jumped = !(Math.hypot(at[0] - this.playerX, at[2] - this.playerZ) < 30);
    this.playerX = at[0];
    this.playerZ = at[2];
  }

  /** Whether the drone can see a car at this place. */
  private visibleFromAir(x: number, z: number): boolean {
    const { position, heading, pitch, height } = runtime.drone;
    const dx = x - position[0];
    const dz = z - position[2];
    const flat = Math.hypot(dx, dz);
    const level = Math.cos(pitch);
    const ahead = -(dx * Math.sin(heading) + dz * Math.cos(heading)) * level - height * Math.sin(pitch);
    if (ahead < Math.hypot(flat, height) * AIR_VIEW - 3) return false;
    return height > ABOVE_ROOFS || this.sight.clear(position[0], position[2], x, z);
  }

  /** Whether the camera behind the player, or that of the drone, can see a car at this pose. */
  private visible(x: number, z: number, heading: number): boolean {
    if (runtime.mode === "fly") return this.visibleFromAir(x, z);
    const lookX = -Math.sin(runtime.viewHeading);
    const lookZ = -Math.cos(runtime.viewHeading);
    const cx = this.playerX - lookX * 6;
    const cz = this.playerZ - lookZ * 6;
    const d = Math.hypot(x - cx, z - cz);
    if ((x - cx) * lookX + (z - cz) * lookZ < d * 0.45 - 3) return false;
    const ex = Math.sin(heading) * HALF_LENGTH;
    const ez = Math.cos(heading) * HALF_LENGTH;
    for (let k = -1; k <= 1; k++) {
      if (this.sight.clear(cx, cz, x + ex * k, z + ez * k)) return true;
      if (this.sight.clear(this.playerX, this.playerZ, x + ex * k, z + ez * k)) return true;
    }
    return false;
  }

  // ---------- path ----------

  /** Point at a distance along the car's path, counted from the start of its edge; may lie before or beyond it. */
  private locate(net: Network, i: number, s: number) {
    const { x, z, y, length } = net;
    let id = this.edge[i]!;
    if (s < 0 && this.previous[i]! >= 0) {
      id = this.previous[i]!;
      s += length[id]!;
    } else {
      for (let k = 0; k < AHEAD && s > length[id]!; k++) {
        const next = this.route[i * AHEAD + k]!;
        if (next < 0) break;
        s -= length[id]!;
        id = next;
      }
    }
    const step = net.step[id]!;
    const q = s / step;
    const a = Math.max(0, Math.min(net.count[id]! - 2, Math.floor(q)));
    const f = q - a;
    const k = net.first[id]! + a;
    const x0 = x[k]!;
    const z0 = z[k]!;
    const x1 = x[k + 1]!;
    const z1 = z[k + 1]!;
    if (Number.isNaN(y[k]!)) y[k] = this.height(x0, z0);
    if (Number.isNaN(y[k + 1]!)) y[k + 1] = this.height(x1, z1);
    this.dx = (x1 - x0) / step;
    this.dz = (z1 - z0) / step;
    this.px = x0 + (x1 - x0) * f;
    this.pz = z0 + (z1 - z0) * f;
    this.py = y[k]! + (y[k + 1]! - y[k]!) * f;
  }

  /**
   * Nearest point of an edge to a place, looking only between two distances along it: `along` it and metres `aside`, to
   * the right. Gives back how far away it is.
   */
  private project(net: Network, id: number, x: number, z: number, from: number, to: number): number {
    const step = net.step[id]!;
    const first = net.first[id]!;
    const last = net.count[id]! - 1;
    let best = Infinity;
    let at = 0;
    for (let k = Math.max(0, Math.floor(from / step)); k <= Math.min(last, Math.ceil(to / step)); k++) {
      const d = (net.x[first + k]! - x) ** 2 + (net.z[first + k]! - z) ** 2;
      if (d < best) {
        best = d;
        at = k;
      }
    }
    const a = first + Math.min(last - 1, at);
    const dx = (net.x[a + 1]! - net.x[a]!) / step;
    const dz = (net.z[a + 1]! - net.z[a]!) / step;
    const rx = x - net.x[a]!;
    const rz = z - net.z[a]!;
    this.dx = dx;
    this.dz = dz;
    this.along = Math.max(0, Math.min(net.length[id]!, (a - first) * step + rx * dx + rz * dz));
    this.aside = rz * dx - rx * dz;
    return Math.sqrt(best);
  }

  /** Fills the plan up to AHEAD edges, choosing a way through every junction. */
  private plan(net: Network, i: number) {
    for (let k = 0; k < AHEAD; k++) {
      const slot = i * AHEAD + k;
      if (this.route[slot]! >= 0) continue;
      const id = k === 0 ? this.edge[i]! : this.route[slot - 1]!;
      const next = net.movement[id] ? net.target[id]! : this.pick(net, i, id);
      if (next < 0) return;
      this.route[slot] = next;
      this.circled[i] = net.ring[next]! < 0 ? 0 : this.circled[i]! + net.sweep[next]!;
    }
  }

  /** Way out of a lane, at random by the traffic each takes; -1 where the lane leaves the loaded cells. */
  private pick(net: Network, i: number, lane: number): number {
    const from = net.nextAt[lane]!;
    const to = net.nextAt[lane + 1]!;
    let total = 0;
    for (let n = from; n < to; n++) total += this.appeal(net, i, lane, n);
    let pick = this.rand() * total;
    for (let n = from; n < to - 1; n++) if ((pick -= this.appeal(net, i, lane, n)) <= 0) return net.next[n]!;
    return to > from ? net.next[to - 1]! : -1;
  }

  /** How likely a driver takes a way out. In a roundabout that depends on how far round the car has come. */
  private appeal({ next, weight, ring, target, lane: lanes }: Network, i: number, lane: number, n: number): number {
    if (ring[lane]! < 0) return weight[n]!;
    const to = target[next[n]!]!;
    const circled = this.circled[i]!;
    if (ring[to]! < 0) return circled > RING_LAST ? 1e6 : weight[n]!;
    if (lanes[lane] === 0) return 1;
    const outwards = lanes[to]! < lanes[lane]!;
    return outwards === (circled > RING_OUT) ? 1 : 1e-6;
  }

  private detour(net: Network, i: number) {
    const id = this.edge[i]!;
    if (net.movement[id]) return;
    const from = net.nextAt[id]!;
    const ways = net.nextAt[id + 1]! - from;
    if (ways < 2) return;
    const other = net.next[from + ((net.next.indexOf(this.route[i * AHEAD]!, from) - from + 1) % ways)]!;
    this.setRoute(net, i, other);
  }

  private setRoute(net: Network, i: number, movement: number) {
    if (net.movement[this.edge[i]!] || net.ring[this.edge[i]!]! < 0) this.circled[i] = 0;
    this.route.fill(-1, i * AHEAD, (i + 1) * AHEAD);
    this.route[i * AHEAD] = movement;
  }

  // ---------- driving ----------

  /** Intelligent Driver Model: lowers `pull` to what following something at this gap allows. */
  private follow(i: number, gap: number, speed: number, rest: number, headway: number) {
    const v = this.v[i]!;
    const a = 1.7;
    if (gap < 0.05) {
      this.pull = -HARDEST;
      return;
    }
    const wanted = rest + Math.max(0, v * headway + (v * (v - speed)) / (2 * Math.sqrt(a * COMFORT)));
    this.pull = Math.min(this.pull, a * (1 - (wanted / gap) ** 2));
  }

  private stopAt(i: number, gap: number) {
    this.follow(i, gap + 0.35, 0, 0.6, 0.35);
  }

  private wantedSpeed(net: Network, i: number): number {
    const id = this.edge[i]!;
    const sample = net.first[id]! + Math.min(net.count[id]! - 1, Math.round(this.s[i]! / net.step[id]!));
    return net.v[sample]! * this.eager[i]!;
  }

  private decide(net: Network, i: number, h: number): number {
    const { movement, length, source, first, v: limit } = net;
    const { state, edge, s: places, v: speeds, ghost, ghostS } = this;
    const v = speeds[i]!;
    const eager = this.eager[i]!;
    const headway = this.headway[i]!;
    const here = edge[i]!;
    const s = places[i]!;
    let wanted = this.wantedSpeed(net, i);
    if (this.swing[i] !== 0) wanted = Math.min(wanted, SWING_SPEED);
    this.pull = 2;
    this.atRed[i] = 0;
    this.noRoom[i] = 0;
    const horizon = (v * v) / 4 + v * 1.5 + 14;
    let base = -s;
    let id = here;
    let held = false;
    for (let k = 0; ; k++) {
      const through = movement[id] === 1;
      const size = length[id]!;
      if (k > 0) {
        const entry = limit[first[id]!]! * eager;
        wanted = Math.min(wanted, Math.sqrt(entry * entry + 3.2 * Math.max(0, base)));
      }
      let blocked = false;
      for (let j = 0; j < POOL; j++) {
        if (j === i || state[j] !== Driving) continue;
        const other = edge[j]!;
        const sj = places[j]!;
        // Someone moving over still fills the lane it leaves.
        if (ghost[j] === id && (k > 0 || ghostS[j]! > s))
          this.follow(i, base + ghostS[j]! - CAR.length, speeds[j]!, 2, headway);
        let gap: number;
        if (other === id) {
          if (k === 0 && (sj < s || (sj === s && j < i))) continue;
          gap = base + sj - CAR.length;
          if (!through && this.granted[j]! < 0) blocked = true;
        } else {
          if (!movement[other]) continue;
          if (through) {
            // Same lane, other way out: the car in front until both ways part.
            if (source[other] !== source[id] || (k === 0 && sj < s)) continue;
            if (sj - HALF_LENGTH > this.conflict(net, other, id)) continue;
            gap = base + sj - CAR.length;
          } else {
            if (source[other] !== id || sj > HALF_LENGTH + 1) continue;
            gap = base + size + sj - CAR.length;
          }
        }
        this.follow(i, gap, speeds[j]!, 2, headway);
      }

      for (let c = net.crossingAt[id]!; c < net.crossingAt[id + 1]!; c++) {
        const index = net.crossing[c]!;
        if (index !== this.zebra) continue;
        const gap = base + net.crossingS[c]! - HALF_LENGTH - net.zebras[index]!.width / 2 - 0.8;
        if (gap > -1 && gap > (v * v) / 13 - 1) this.stopAt(i, Math.max(0, gap));
      }

      if (!through) {
        for (let n = net.signalAt[id]!; n < net.signalAt[id + 1]! && !held; n++) {
          const index = net.signal[n]!;
          const gap = base + net.signalS[n]! - HALF_LENGTH;
          const phase = this.phases[index]!;
          if (gap < -0.2 || phase === 0 || phase === Out) continue;
          if (phase === 1) {
            const makes = v > 2 && gap < v * (this.amberLeft[index]! - 0.4);
            if (makes || gap < (v * v) / 11) continue;
          }
          this.stopAt(i, gap);
          if (gap < 30) this.atRed[i] = 1;
          held = true;
        }
        const next = this.route[i * AHEAD + k]!;
        const gap = base + size - HALF_LENGTH;
        if (held && this.granted[i] === next) this.granted[i] = -1;
        if (held) break;
        if (next < 0) {
          // The next cell is not there yet.
          this.stopAt(i, Math.max(0, gap));
          break;
        }
        if (this.granted[i] !== next) {
          if (gap < (v * v) / 3.6 + v * 0.8 + 6) {
            if (!blocked && k < 2 && this.mayEnter(net, i, next, id)) this.granted[i] = next;
            else {
              this.stopAt(i, gap);
              if (v < 0.5 && gap < 4) this.waiting[i]! += h;
              // No gap in the outer lane of the roundabout: once more round.
              const { ring } = net;
              if (k === 0 && gap < 5 && ring[id]! >= 0 && ring[next]! >= 0 && ring[next] !== ring[id]) this.detour(net, i);
              break;
            }
          } else break;
        }
      }
      base += size;
      if (base > horizon || k >= AHEAD) break;
      id = this.route[i * AHEAD + k]!;
      if (id < 0) break;
    }
    if (!movement[here]) this.heedLanes(net, i, here);
    this.avoid(net, i);

    const share = (v / Math.max(0.5, wanted)) ** 2;
    const free = v > wanted ? Math.max(-4, (wanted - v) / 0.4) : 1.7 * (1 - share * share);
    return Math.max(-HARDEST, Math.min(free, this.pull));
  }

  /** Cars in the lanes beside: never past one on its right, nor into the one ahead while moving over. */
  private heedLanes(net: Network, i: number, here: number) {
    const left = net.left[here]!;
    const leaving = this.ghost[i]!;
    if (left < 0 && leaving < 0) return;
    const v = this.v[i]!;
    const c = this.cars[i]!;
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.state[j] !== Driving) continue;
      const vj = this.v[j]!;
      if (leaving >= 0 && this.edge[j] === leaving) {
        const gap = this.s[j]! - this.ghostS[i]! - CAR.length;
        if (gap > -CAR.length) this.follow(i, gap, vj, 1.5, 0.6);
      }
      if (left < 0 || this.edge[j] !== left || vj < QUEUE) continue;
      const way = this.route[j * AHEAD]!;
      if (way >= 0 && net.turn[way]! > LEFT_TURN && net.length[left]! - this.s[j]! < 60) continue;
      const other = this.cars[j]!;
      const ahead = (other.x - c.x) * fx + (other.z - c.z) * fz;
      if (ahead > 0.5 && ahead < CAR.length + 3 + Math.max(0, v - vj) * 2.5)
        this.pull = Math.min(this.pull, Math.max(-2.5, (vj - v) * 0.9));
    }
  }

  /** Brakes for whatever stands or comes into the way: the player and crashed cars. */
  private avoid(net: Network, i: number) {
    const v = this.v[i]!;
    const s = this.s[i]!;
    const c = this.cars[i]!;
    const look = Math.min(50, (v * v) / 5 + v * 1.2 + 9);
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    this.blocked[i] = 0;
    const aside = this.offset[i] !== 0 || this.swing[i] !== 0;
    let any = false;
    for (let o = 0; o < this.obstacles && !any; o++) {
      if (this.owner[o] === i) continue;
      const rx = this.ox[o]! - c.x;
      const rz = this.oz[o]! - c.z;
      any = Math.abs(rx) < look + 25 && Math.abs(rz) < look + 25;
    }
    if (!any) return;
    for (let d = 0; d <= look; d += 1.2) {
      this.locate(net, i, s + HALF_LENGTH + d);
      if (aside) this.stepAside(i, HALF_LENGTH + d);
      const arrival = Math.min(2.5, (d + HALF_LENGTH) / Math.max(3, v));
      for (let o = 0; o < this.obstacles; o++) {
        const owner = this.owner[o]!;
        if (owner === i || Math.abs(this.oy[o]! - this.py) > LEVEL) continue;
        const reach = this.or[o]! + REACH;
        const rx = this.ox[o]! - this.px;
        const rz = this.oz[o]! - this.pz;
        const along = this.ovx[o]! * this.dx + this.ovz[o]! * this.dz;
        if (rx * rx + rz * rz < reach * reach) {
          // Whoever touches the tail or the side is not in the way.
          if ((this.ox[o]! - c.x) * fx + (this.oz[o]! - c.z) * fz < 1.5) continue;
          const down = owner === Parked || (owner >= 0 && this.state[owner] === Loose);
          if (down) {
            this.blocked[i] = 1;
            this.blockedAt[i] = d;
          }
          // Coming to a stop close behind it would leave no way round.
          const rest = down && this.swing[i] === 0 ? STEERING_ROOM : 1.6;
          this.follow(i, d + 0.3, Math.max(0, along), rest, 1);
          return;
        }
        const speed = Math.hypot(this.ovx[o]!, this.ovz[o]!);
        if (speed < 0.8 || Math.abs(along) > speed * 0.8) continue;
        const mx = rx + this.ovx[o]! * arrival;
        const mz = rz + this.ovz[o]! * arrival;
        if (mx * mx + mz * mz < reach * reach && d > 0.5) {
          this.follow(i, d, 0, 1, 0.2);
          return;
        }
      }
    }
  }

  // ---------- junctions ----------

  /** Distance along movement a after which it is clear of movement b of the same junction, -1 when they never meet. */
  private conflict({ junction, conflictAt, size, conflicts, index }: Network, a: number, b: number): number {
    const j = junction[a]!;
    return conflicts[conflictAt[j]! + index[a]! * size[j]! + index[b]!]!;
  }

  /** Whether another car holds a movement that crosses this one and has not cleared the shared stretch. */
  private taken(net: Network, i: number, m: number): boolean {
    const { junction, source, length } = net;
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.state[j] !== Driving) continue;
      const next = this.granted[j]!;
      if (next >= 0 && junction[next] === junction[m] && source[next] !== source[m] && this.conflict(net, next, m) >= 0)
        return true;
      const now = this.occupied[j]!;
      if (now >= 0) {
        if (junction[now] !== junction[m] || source[now] === source[m]) continue;
        const tail = this.s[j]! - HALF_LENGTH + (this.edge[j] === now ? 0 : length[now]!);
        if (tail < this.conflict(net, now, m)) return true;
      }
    }
    return false;
  }

  /** Room for one more car on a lane, counting everyone already on the way there. */
  private hasRoom({ target, length }: Network, i: number, lane: number): boolean {
    let room = length[lane]!;
    let coming = 0;
    for (let j = 0; j < POOL; j++) {
      if (this.state[j] === Loose && this.edge[j] === lane) room = Math.min(room, this.s[j]! - HALF_LENGTH - 1);
      if (j === i || this.state[j] !== Driving) continue;
      if (this.ghost[j] === lane) room = Math.min(room, this.ghostS[j]! - HALF_LENGTH);
      if (this.edge[j] === lane) {
        room = Math.min(room, this.s[j]! - HALF_LENGTH + this.v[j]! ** 2 / 6);
        continue;
      }
      const next = this.granted[j]!;
      const now = this.occupied[j]!;
      if (next >= 0 && target[next] === lane) coming++;
      else if (now >= 0 && now === this.edge[j] && target[now] === lane) coming++;
    }
    return room - coming * (CAR.length + 2.2) > CAR.length + 0.8;
  }

  /** Whether a lane of a roundabout takes one more car and those in it can still move on. */
  private ringHasRoom({ ring, ringRoom, movement }: Network, i: number, round: number): boolean {
    let inside = 0;
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.state[j] !== Driving) continue;
      const now = ring[this.edge[j]!]!;
      // Cars in its inner lane that are about to move out come before those that enter.
      const next = now >= 0 && ring[this.edge[i]!]! < 0 ? this.route[j * AHEAD]! : this.granted[j]!;
      const then = now >= 0 && next >= 0 && !movement[next] ? this.route[j * AHEAD + 1]! : next;
      if (now === round || (then >= 0 && ring[then] === round)) inside++;
    }
    return inside < ringRoom[round]!;
  }

  /** Seconds the car needs until all of it has gone through movement m, the next one on its way. */
  private crossingTime({ length }: Network, i: number, m: number): number {
    const v = this.v[i]!;
    const way = length[this.edge[i]!]! - this.s[i]! + length[m]! + HALF_LENGTH;
    return (Math.sqrt(v * v + 2 * PULL_AWAY * way) - v) / PULL_AWAY;
  }

  /** Whether a car with priority gets to a movement it crosses within the next seconds. */
  private approaches(net: Network, j: number, m: number, seconds: number): boolean {
    const { junction, movement, source, length, yields } = net;
    const reach = this.v[j]! * seconds + 4;
    let id = this.edge[j]!;
    let start = -this.s[j]! - HALF_LENGTH;
    for (let k = 0; ; k++) {
      if (movement[id]) {
        if (junction[id] === junction[m] && source[id] !== source[m]) {
          const clear = this.conflict(net, id, m);
          if (clear >= 0 && start < reach && (k > 0 || this.s[j]! - HALF_LENGTH < clear)) return true;
        }
      } else if (yields[id] === Yield.Always) return false;
      start += length[id]!;
      if (start > reach || k === AHEAD) return false;
      id = this.route[j * AHEAD + k]!;
      if (id < 0) return false;
    }
  }

  /** Whether the car may take movement m out of its lane now. */
  private mayEnter(net: Network, i: number, m: number, lane: number): boolean {
    const { junction, movement, target, length, yields, heading, turn, ring } = net;
    if (this.taken(net, i, m)) return false;
    if (!this.hasRoom(net, i, target[m]!)) {
      this.noRoom[i] = 1;
      return false;
    }
    if (this.obstructed(net, i, m)) {
      this.noRoom[i] = 1;
      return false;
    }
    if (ring[m]! >= 0 && ring[m] !== ring[lane] && !this.ringHasRoom(net, i, ring[m]!)) return false;
    const yielding = yields[lane] === Yield.Always;
    // Inside a roundabout, who moves out from the inner lane minds those in the outer one.
    const outwards = ring[lane]! >= 0 && ring[m]! >= 0 && ring[m] !== ring[lane];
    const seconds = yielding || outwards ? this.crossingTime(net, i, m) * GAP : 0;
    const round = net.round[junction[m]!] === 1;
    const patient = this.waiting[i]! < PATIENCE + (i % 7) * 0.3;
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.state[j] !== Driving || this.granted[j]! >= 0 || this.atRed[j] || this.noRoom[j]) continue;
      if (seconds > 0 && this.approaches(net, j, m, seconds)) return false;
      const from = this.edge[j]!;
      if (movement[from] || junction[from] !== junction[m] || from === lane) continue;
      // Who has to give way in any case neither goes first nor is let in.
      if (yields[from] === Yield.Always && !yielding) continue;
      const way = this.route[j * AHEAD]!;
      if (way < 0) continue;
      if (this.conflict(net, way, m) < 0) continue;
      // A steady flow has to let in whoever has been standing at its line for long.
      if (this.waiting[j]! > this.waiting[i]! && this.overdue(j)) return false;
      if (!patient || round) continue;
      const vj = this.v[j]!;
      if (length[from]! - this.s[j]! - HALF_LENGTH > vj * 3 + 4) continue;
      if (yields[lane] !== yields[from]) {
        if (yields[lane]! > yields[from]!) return false;
        continue;
      }
      const angle = wrap(heading[from]! - heading[lane]!);
      const oncoming = Math.abs(angle) > 2.36;
      if (oncoming ? turn[m]! > LEFT_TURN && turn[way]! <= LEFT_TURN : angle > 0.5) return false;
    }
    return true;
  }

  /** The longer the queue behind a driver, the sooner the others let that driver go. */
  private overdue(j: number): boolean {
    const waited = this.waiting[j]!;
    if (waited < 1) return false;
    let left = OVERDUE - waited;
    for (let q = 0; q < POOL && left > 0; q++)
      if (this.state[q] === Driving && this.edge[q] === this.edge[j] && this.still[q]! > 0) left -= 1;
    return left <= 0;
  }

  /** Whether an obstacle is on the same level as a point of the network, not above or below a bridge. */
  private level({ x, y, z }: Network, k: number, o: number): boolean {
    if (Number.isNaN(y[k]!)) y[k] = this.height(x[k]!, z[k]!);
    return Math.abs(y[k]! - this.oy[o]!) < LEVEL;
  }

  /** Whether the player or a wreck is on the way through, or about to be. */
  private obstructed(net: Network, i: number, m: number): boolean {
    const { x, z } = net;
    const c = this.cars[i]!;
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    const lane = net.target[m]!;
    const stride = Math.max(1, Math.round(1 / net.step[m]!));
    const end = net.first[m]! + net.count[m]!;
    const beyond = net.first[lane]! + Math.min(net.count[lane]!, Math.ceil(6 / net.step[lane]!));
    for (let o = 0; o < this.obstacles; o++) {
      const ox = this.ox[o]!;
      const oz = this.oz[o]!;
      if (this.owner[o] === i) continue;
      if (Math.abs(ox - c.x) > 80 || Math.abs(oz - c.z) > 80) continue;
      if ((ox - c.x) * fx + (oz - c.z) * fz < 1.5) continue;
      const reach = (this.or[o]! + REACH) ** 2;
      const moving = Math.hypot(this.ovx[o]!, this.ovz[o]!) > 1.5;
      for (let t = 0; t <= (moving ? 1.8 : 0); t += 0.6) {
        const ax = ox + this.ovx[o]! * t;
        const az = oz + this.ovz[o]! * t;
        for (let k = net.first[m]!; k < end; k += stride)
          if ((x[k]! - ax) ** 2 + (z[k]! - az) ** 2 < reach && this.level(net, k, o)) return true;
        for (let k = net.first[lane]!; k < beyond; k++)
          if ((x[k]! - ax) ** 2 + (z[k]! - az) ** 2 < reach && this.level(net, k, o)) return true;
      }
    }
    return false;
  }

  // ---------- lanes side by side ----------

  /** On entering a street with several lanes: picks the way on from all of them, and with it the lane to be in. */
  private chooseWay(net: Network, i: number) {
    this.aim[i] = -1;
    const own = this.edge[i]!;
    const { left, right, nextAt, next, weight } = net;
    if (left[own]! < 0 && right[own]! < 0) return;
    let outer = own;
    while (right[outer]! >= 0) outer = right[outer]!;
    let total = 0;
    for (let lane = outer; lane >= 0; lane = left[lane]!)
      for (let n = nextAt[lane]!; n < nextAt[lane + 1]!; n++) total += weight[n]!;
    let pick = this.rand() * total;
    for (let lane = outer; lane >= 0; lane = left[lane]!)
      for (let n = nextAt[lane]!; n < nextAt[lane + 1]!; n++) {
        if ((pick -= weight[n]!) > 0) continue;
        // Its own lane already has a plan.
        if (lane !== own) this.aim[i] = next[n]!;
        return;
      }
  }

  /** Way out of a lane that leads where movement m does, -1 for none. */
  private likewise(net: Network, lane: number, m: number): number {
    for (let n = net.nextAt[lane]!; n < net.nextAt[lane + 1]!; n++) {
      const other = net.next[n]!;
      if (net.junction[other] === net.junction[m] && Math.abs(net.turn[other]! - net.turn[m]!) < 0.4) return other;
    }
    return -1;
  }

  /** Moves over to the lane the way on asks for, past someone slow on the left, and back to the right afterwards. */
  private chooseLane(net: Network, i: number) {
    const id = this.edge[i]!;
    if (net.movement[id] || this.offset[i] !== 0 || this.swing[i] !== 0) return;
    const left = net.left[id]!;
    const right = net.right[id]!;
    if (left < 0 && right < 0) return;
    const s = this.s[i]!;
    const v = this.v[i]!;
    const rest = net.length[id]! - s;
    const span = Math.max(SHIFT_LENGTH, v * SHIFT_TIME);
    if (this.granted[i]! >= 0 || rest < span + 10) this.aim[i] = -1;
    if (this.granted[i]! >= 0 || rest < span + 10 || s < HALF_LENGTH + 4) return;

    const aim = this.aim[i]!;
    if (aim >= 0) {
      const goal = net.source[aim]!;
      let lane = left;
      while (lane >= 0 && lane !== goal) lane = net.left[lane]!;
      this.moveOver(net, i, lane === goal ? left : right, span, 6);
      return;
    }
    if (this.clock - this.settled[i]! < SETTLE || v < QUEUE) return;
    if (right >= 0 && rest > 90 && this.moveOver(net, i, right, span, 25 + v * 1.5)) return;
    if (left < 0 || rest < span * 2 + 60) return;
    const wanted = this.wantedSpeed(net, i);
    for (let j = 0; j < POOL; j++) {
      if (this.state[j] !== Driving || this.edge[j] !== id || this.v[j]! > wanted * 0.8) continue;
      const gap = this.s[j]! - s - CAR.length;
      if (gap > 0 && gap < 12 + v * 1.5) {
        this.moveOver(net, i, left, span, 25 + v);
        return;
      }
    }
  }

  /** Starts for the lane beside if there is a gap in it, with at least `clear` metres to the car in front. */
  private moveOver(net: Network, i: number, lane: number, span: number, clear: number): boolean {
    const id = this.edge[i]!;
    const old = this.route[i * AHEAD]!;
    const aim = this.aim[i]!;
    let way = aim >= 0 && net.source[aim] === lane ? aim : -1;
    if (way < 0 && old >= 0) way = this.likewise(net, lane, old);
    // Off to the right only for good; a lane to the left may be left again in time.
    if (way < 0 && old >= 0 && aim < 0 && lane === net.right[id]) return false;

    const v = this.v[i]!;
    this.locate(net, i, this.s[i]!);
    const x = this.px;
    const z = this.pz;
    const guess = (this.s[i]! * net.length[lane]!) / net.length[id]!;
    const apart = this.project(net, lane, x, z, guess - 20, guess + 20);
    const at = this.along;
    const aside = this.aside;
    if (apart > 5 || at < HALF_LENGTH + 4 || net.length[lane]! - at < span + 6) return false;
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.state[j] !== Driving) continue;
      const vj = this.v[j]!;
      const there = this.edge[j] === lane ? this.s[j]! : this.ghost[j] === lane ? this.ghostS[j]! : NaN;
      if (Number.isNaN(there)) {
        const coming = this.granted[j]! >= 0 ? this.granted[j]! : this.occupied[j]!;
        if (coming >= 0 && net.target[coming] === lane && at < 25 + vj * 2) return false;
        continue;
      }
      const gap = Math.abs(there - at) - CAR.length;
      if (there >= at ? gap < Math.max(vj < v + 1 ? clear : 6, 2 + (v - vj) * 3) : gap < 3 + vj * 0.6 + Math.max(0, vj - v) * 3)
        return false;
    }
    for (let o = 0; o < this.obstacles; o++) {
      const rx = this.ox[o]! - x;
      const rz = this.oz[o]! - z;
      const along = rx * this.dx + rz * this.dz;
      const speed = this.ovx[o]! * this.dx + this.ovz[o]! * this.dz;
      const across = rz * this.dx - rx * this.dz + aside;
      if (Math.abs(across) < 2.2 && along > -8 - Math.max(0, speed - v) * 3 && along < 10 + Math.max(0, v - speed) * 4)
        return false;
    }

    const c = this.cars[i]!;
    const { x: beforeX, z: beforeZ } = c;
    this.ghost[i] = id;
    this.ghostS[i] = this.s[i]!;
    this.edge[i] = lane;
    this.previous[i] = -1;
    this.s[i] = at;
    this.offset[i] = aside;
    this.shifted[i] = 0;
    this.span[i] = span;
    this.settled[i] = this.clock;
    // Without a way on from here the car has to come back in time.
    this.aim[i] = way >= 0 ? -1 : aim >= 0 ? aim : old;
    this.setRoute(net, i, way);
    this.plan(net, i);
    this.pose(net, i, 0);
    this.driftX[i]! += beforeX - c.x;
    this.driftZ[i]! += beforeZ - c.z;
    c.x = beforeX;
    c.z = beforeZ;
    return true;
  }

  /** Swings out round the broken-down or pushed car ahead if the road beside it is wide enough and nobody comes. */
  private goRound(net: Network, i: number) {
    if (!this.blocked[i] || this.swing[i] !== 0 || this.offset[i] !== 0 || this.blockedAt[i]! > 24) return;
    // From the front axle to the end of its lane, or of the next one from inside a junction.
    const id = this.edge[i]!;
    let rest = net.length[id]! - this.s[i]! - AXLE;
    if (net.movement[id]) rest += net.length[net.target[id]!]!;
    const near = this.blockedAt[i]! + HALF_LENGTH - AXLE;
    for (const over of SWING_OVER) {
      if (over > near + 2.5) continue;
      const hold = Math.max(0, near - over) + CAR.length + 3.5;
      if (over * 2 + hold > rest) continue;
      for (const aside of SWING_ASIDE) {
        this.swing[i] = aside;
        this.swung[i] = 0;
        this.swingOver[i] = over;
        this.swingHold[i] = hold;
        if (!this.swingFits(net, i)) continue;
        this.addSwing(net, i);
        return;
      }
    }
    this.swing[i] = 0;
  }

  /** Whether the way round just set for a car stays on the road and clear of everything that stands or comes. */
  private swingFits(net: Network, i: number): boolean {
    const c = this.cars[i]!;
    const end = this.swingOver[i]! * 2 + this.swingHold[i]!;
    const seconds = end / SWING_SPEED + 2;
    const { swingX, swingZ } = this;
    let points = 0;
    for (let d = 0; d < end + 2 && points < swingX.length; d += 0.9) {
      const aside = this.asideAt(i, d);
      this.locate(net, i, this.s[i]! + AXLE + d);
      const x = this.px - this.dz * aside;
      const z = this.pz + this.dx * aside;
      if (Math.abs(aside) > 0.2)
        for (const side of [-0.95, 0.95])
          if (this.road.at(x - this.dz * side, z + this.dx * side) !== Road.Free) return false;
      for (let o = 0; o < this.obstacles; o++) {
        if (this.owner[o] === i) continue;
        const reach = this.or[o]! + REACH;
        if ((this.ox[o]! - x) ** 2 + (this.oz[o]! - z) ** 2 < reach * reach) return false;
      }
      if (Math.abs(aside) < 0.6) continue;
      swingX[points] = x;
      swingZ[points++] = z;
    }
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.state[j] !== Driving) continue;
      const o = this.cars[j]!;
      const rx = o.x - c.x;
      const rz = o.z - c.z;
      if (rx * rx + rz * rz > 150 * 150) continue;
      // Those behind in the same direction wait for this one.
      if (rx * fx + rz * fz < 0 && Math.cos(o.heading - c.heading) > 0.5) continue;
      const speed = this.v[j]!;
      for (let t = 0; t <= seconds; t += 0.4) {
        this.locate(net, j, this.s[j]! + speed * t);
        for (let k = 0; k < points; k++)
          if ((swingX[k]! - this.px) ** 2 + (swingZ[k]! - this.pz) ** 2 < 9) return false;
        if (speed < 0.3) break;
      }
    }
    return true;
  }

  /** Metres to the right of the lane for an axle, `d` metres after the front one began to move over or to swing out. */
  private asideAt(i: number, d: number): number {
    if (this.swing[i] !== 0) {
      const over = this.swingOver[i]!;
      const back = d - over - this.swingHold[i]!;
      const t = Math.max(0, Math.min(1, back > 0 ? 1 - back / over : d / over));
      return this.swing[i]! * t * t * (3 - 2 * t);
    }
    if (this.offset[i] === 0) return 0;
    const t = Math.max(0, Math.min(1, d / this.span[i]!));
    return this.offset[i]! * (1 - t * t * (3 - 2 * t));
  }

  /** Moves the point just located, `ahead` metres from the middle of the car, to where the car will really pass. */
  private stepAside(i: number, ahead: number) {
    const driven = this.swing[i] !== 0 ? this.swung[i]! : this.shifted[i]!;
    const aside = this.asideAt(i, driven + ahead - AXLE);
    this.px -= this.dz * aside;
    this.pz += this.dx * aside;
  }

  // ---------- motion ----------

  private move(net: Network, i: number, h: number) {
    const { length, movement } = net;
    const v0 = this.v[i]!;
    const v1 = Math.max(0, v0 + this.acc[i]! * h);
    const driven = ((v0 + v1) / 2) * h;
    this.v[i] = v1;
    this.s[i]! += driven;
    this.still[i] = v1 < 0.1 ? this.still[i]! + h : 0;
    if (v1 > 1) this.waiting[i] = 0;
    if (this.offset[i] !== 0) {
      this.shifted[i]! += driven;
      this.ghostS[i]! += driven;
      if (this.shifted[i]! > this.span[i]! * 0.65) this.ghost[i] = -1;
      if (this.shifted[i]! > this.span[i]! + CAR.wheelbase) this.offset[i] = 0;
    }
    if (this.swing[i] !== 0) {
      this.swung[i]! += driven;
      if (this.swung[i]! > this.swingOver[i]! * 2 + this.swingHold[i]! + CAR.wheelbase) this.swing[i] = 0;
    }
    if (this.twist[i] !== 0) this.twist[i] = Math.abs(this.twist[i]!) < 1e-3 ? 0 : this.twist[i]! * Math.exp(-driven / 3);
    // The way ahead stays full or blocked: try the next way out every few seconds, keeping the turn in the queue.
    if (this.noRoom[i] && this.waiting[i]! > 2 && this.waiting[i]! % 3 < h && this.granted[i]! < 0) this.detour(net, i);
    while (this.s[i]! > length[this.edge[i]!]!) {
      const next = this.route[i * AHEAD]!;
      const end = length[this.edge[i]!]!;
      if (next < 0) {
        this.s[i] = end;
        this.v[i] = 0;
        break;
      }
      this.s[i]! -= end;
      this.previous[i] = this.edge[i]!;
      this.edge[i] = next;
      this.ghost[i] = -1;
      for (let k = 0; k < AHEAD - 1; k++) this.route[i * AHEAD + k] = this.route[i * AHEAD + k + 1]!;
      this.route[i * AHEAD + AHEAD - 1] = -1;
      if (movement[next]) {
        this.occupied[i] = next;
        this.granted[i] = -1;
      } else this.chooseWay(net, i);
    }
    if (!movement[this.edge[i]!] && this.s[i]! > HALF_LENGTH + 0.4) this.occupied[i] = -1;
    this.plan(net, i);
    this.pose(net, i, h);
  }

  private pose(net: Network, i: number, h: number) {
    const c = this.cars[i]!;
    const s = this.s[i]!;
    if (this.driftX[i] !== 0 || this.driftZ[i] !== 0) {
      // Eased out, and never faster than a car can slide over.
      const fade = Math.max(Math.exp(-h * 2), 1 - (1.5 * h) / Math.hypot(this.driftX[i]!, this.driftZ[i]!));
      this.driftX[i]! *= fade;
      this.driftZ[i]! *= fade;
    }
    this.locate(net, i, s - AXLE);
    let rx = this.px;
    const ry = this.py;
    let rz = this.pz;
    this.locate(net, i, s + AXLE);
    let fx = this.px;
    let fz = this.pz;
    if (this.offset[i] !== 0 || this.swing[i] !== 0) {
      const driven = this.swing[i] !== 0 ? this.swung[i]! : this.shifted[i]!;
      // Square to the car itself: the points of a lane join at an angle, which would show metres away from it.
      const l = Math.hypot(fx - rx, fz - rz);
      const nx = (rz - fz) / l;
      const nz = (fx - rx) / l;
      const rear = this.asideAt(i, driven - CAR.wheelbase);
      const front = this.asideAt(i, driven);
      rx += nx * rear;
      rz += nz * rear;
      fx += nx * front;
      fz += nz * front;
    }
    c.x = (rx + fx) / 2 + this.driftX[i]!;
    c.z = (rz + fz) / 2 + this.driftZ[i]!;
    c.y = (ry + this.py) / 2;
    c.heading = Math.atan2(rx - fx, rz - fz) + this.twist[i]!;
    c.pitch = Math.atan((this.py - ry) / CAR.wheelbase);
    const wheel = wrap(Math.atan2(-this.dx, -this.dz) - c.heading);
    c.steer += (Math.max(-0.6, Math.min(0.6, wheel)) - c.steer) * Math.min(1, h * 8);
    c.speed = this.v[i]!;
    // Keep angles continuous: the renderer interpolates between physics samples.
    c.spin += (c.speed * h) / CAR.wheelRadius;
    c.braking = this.acc[i]! < -0.7 || c.speed < 0.15;
    c.indicator = this.signalling(net, i);
  }

  private signalling(net: Network, i: number): -1 | 0 | 1 {
    if (this.swing[i] !== 0) {
      const out = this.swung[i]! < this.swingOver[i]! + this.swingHold[i]! / 2;
      return this.swing[i]! < 0 === out ? 1 : -1;
    }
    if (this.offset[i] !== 0) return this.offset[i]! > 0 ? 1 : -1;
    const id = this.edge[i]!;
    let m = id;
    if (!net.movement[id]) {
      m = this.route[i * AHEAD]!;
      if (m < 0 || net.length[id]! - this.s[i]! > 30) return 0;
    }
    if (net.ring[net.source[m]!]! >= 0) return net.ring[m]! < 0 ? -1 : 0;
    if (Math.abs(net.turn[m]!) < 0.5) return 0;
    return net.turn[m]! > 0 ? 1 : -1;
  }

  /** Lets a released car drive on along its lane if it stands on it, or close beside it. */
  private rejoin(net: Network, i: number) {
    const c = this.cars[i]!;
    const id = this.edge[i]!;
    const now = c.speed;
    // Until it manages to, it stands there.
    c.speed = 0;
    if (id < 0 || Math.abs(c.pitch) > 0.35) return;
    const size = net.length[id]!;
    this.project(net, id, c.x, c.z, this.s[i]! - 12, this.s[i]! + 12);
    const at = this.along;
    const aside = this.aside;
    const twist = wrap(c.heading - Math.atan2(-this.dx, -this.dz));
    if (Math.abs(aside) > ASTRAY || Math.abs(twist) > ASKEW || at < AXLE || at >= size) return;
    const from = !net.movement[id] && at < HALF_LENGTH + 0.4 ? this.previous[i]! : -1;
    const on = net.movement[id] ? id : from;
    if (on >= 0 && this.taken(net, i, on)) return;
    if (Math.abs(aside) > 0.7) {
      // It pulls out like anyone else, when nobody is beside it.
      for (let j = 0; j < POOL; j++) {
        if (j === i || this.state[j] === Off) continue;
        const o = this.cars[j]!;
        const near = Math.abs(o.speed) < 0.3 ? 3.5 : 7 + 2 * Math.abs(o.speed);
        if (Math.hypot(o.x - c.x, o.z - c.z) < near) return;
      }
    }
    const { x, z, heading } = c;
    this.occupied[i] = on;
    this.s[i] = at;
    this.v[i] = Math.max(0, now);
    this.acc[i] = 0;
    this.waiting[i] = this.still[i] = 0;
    this.offset[i] = Math.abs(aside) > 0.05 ? aside : 0;
    this.shifted[i] = 0;
    this.span[i] = 7 + Math.abs(aside) * 3;
    this.driftX[i] = this.driftZ[i] = this.twist[i] = 0;
    this.state[i] = Driving;
    c.hazards = false;
    this.plan(net, i);
    this.pose(net, i, 0);
    this.driftX[i] = x - c.x;
    this.driftZ[i] = z - c.z;
    this.twist[i] = wrap(heading - c.heading);
    c.x = x;
    c.z = z;
    c.heading = heading;
  }

  /** Finds the edge under a car whose own has gone or changed: a street that now goes on into another cell. */
  private resettle(net: Network, i: number) {
    const c = this.cars[i]!;
    let best = 1;
    let edge = -1;
    for (let id = 0; id < net.length.length; id++) {
      const first = net.first[id]!;
      const size = net.length[id]!;
      const reach = size + 5;
      if (Math.abs(net.x[first]! - c.x) > reach || Math.abs(net.z[first]! - c.z) > reach) continue;
      const d = this.project(net, id, c.x, c.z, 0, size);
      if (d > 1.5 || Math.cos(c.heading - Math.atan2(-this.dx, -this.dz)) < 0.9) continue;
      const off = Math.abs(this.aside);
      if (off >= best) continue;
      best = off;
      edge = id;
      this.s[i] = this.along;
    }
    this.edge[i] = edge;
    this.previous[i] = -1;
    this.granted[i] = -1;
    this.ghost[i] = -1;
    this.offset[i] = 0;
    this.swing[i] = 0;
    this.aim[i] = -1;
    this.setRoute(net, i, -1);
    if (this.state[i] !== Driving) return;
    if (edge < 0) {
      this.occupied[i] = -1;
      this.state[i] = Loose;
      return;
    }
    this.occupied[i] = net.movement[edge] ? edge : -1;
    this.plan(net, i);
    const { x, z } = c;
    this.driftX[i] = this.driftZ[i] = 0;
    this.pose(net, i, 0);
    this.driftX[i] = x - c.x;
    this.driftZ[i] = z - c.z;
    c.x = x;
    c.z = z;
  }

  // ---------- population ----------

  private remove(i: number) {
    this.state[i] = Off;
    this.granted[i] = -1;
    this.occupied[i] = -1;
    this.ghost[i] = -1;
    this.cars[i]!.active = false;
  }

  private recycle(net: Network, i: number) {
    const state = this.state[i]!;
    if (state === Off || state === Held) return;
    const c = this.cars[i]!;
    const d = Math.hypot(c.x - this.playerX, c.z - this.playerZ);
    if (c.hazards && d < FARTHEST) {
      const stood = this.clock - this.crashed[i]!;
      if (stood < (c.broken ? WRECK_STAYS : ABANDONED) && !this.crowded(i)) return;
    }
    if (d < 25 || !(d > FARTHEST || state === Loose || this.still[i]! > STUCK)) return;
    if (d > HORIZON + 40 || !this.visible(c.x, c.z, c.heading)) this.remove(i);
  }

  /** Whether too many cars are broken down and this one is the oldest of them. */
  private crowded(i: number): boolean {
    let wrecks = 0;
    for (let j = 0; j < POOL; j++) {
      if (this.state[j] !== Loose || !this.cars[j]!.hazards) continue;
      wrecks++;
      if (this.crashed[j]! < this.crashed[i]!) return false;
    }
    return wrecks > WRECKS;
  }

  /** Clears the streets the player has just left behind by appearing somewhere else. */
  private abandon() {
    for (let i = 0; i < POOL; i++) {
      const c = this.cars[i]!;
      if (this.state[i] === Driving && Math.hypot(c.x - this.playerX, c.z - this.playerZ) > FARTHEST) this.remove(i);
    }
  }

  private spawn(net: Network, tries: number, anywhere: boolean) {
    const { spotCells, spotSum, spotEdge, spotS } = net;
    let slot = 0;
    while (slot < POOL && this.state[slot] !== Off) slot++;
    if (slot === POOL) return;
    for (const { x, z, from, to } of spotCells) {
      const reach = CELL / 2 + (anywhere ? FARTHEST : HORIZON);
      if (Math.abs(x - this.playerX) > reach || Math.abs(z - this.playerZ) > reach) continue;
      const before = from > 0 ? spotSum[from - 1]! : 0;
      for (let t = 0; t < tries; t++) {
        while (slot < POOL && this.state[slot] !== Off) slot++;
        if (slot === POOL) return;
        const pick = before + this.rand() * (spotSum[to - 1]! - before);
        let low = from;
        let high = to - 1;
        while (low < high) {
          const mid = (low + high) >> 1;
          if (spotSum[mid]! < pick) low = mid + 1;
          else high = mid;
        }
        this.place(net, slot, spotEdge[low]!, spotS[low]!, anywhere);
      }
    }
  }

  private place(net: Network, i: number, id: number, s: number, anywhere: boolean) {
    const { x, z, v: limit, target } = net;
    const k = net.first[id]! + Math.min(net.count[id]! - 2, Math.round(s / net.step[id]!));
    const cx = x[k]!;
    const cz = z[k]!;
    const d = Math.hypot(cx - this.playerX, cz - this.playerZ);
    const far = d > HORIZON && d < HORIZON + 25 && !anywhere;
    if (d < NEAREST || (d > FARTHEST - 5 && !far)) return;
    const eager = 0.84 + this.rand() * 0.22;
    let stop = net.length[id]! - s - HALF_LENGTH - 1;
    for (let n = net.signalAt[id]!; n < net.signalAt[id + 1]!; n++) {
      const gap = net.signalS[n]! - s - HALF_LENGTH - 1;
      if (gap > -HALF_LENGTH - 2) stop = Math.min(stop, gap);
    }
    if (stop < 1) return;
    const speed = Math.min(limit[k]! * eager, Math.sqrt(2.6 * stop));
    for (let j = 0; j < POOL; j++) {
      if (this.state[j] === Off) continue;
      const c = this.cars[j]!;
      if (Math.hypot(c.x - cx, c.z - cz) < 13) return;
      const next = this.granted[j]!;
      const now = this.occupied[j]!;
      // Someone was promised the room at the start of this lane.
      if (next >= 0 && target[next] === id && s < 40) return;
      if (now >= 0 && target[now] === id && s < 40) return;
      if (this.edge[j] !== id) continue;
      const gap = Math.abs(this.s[j]! - s) - CAR.length;
      if (gap < 4 + 2 * Math.max(speed, this.v[j]!)) return;
    }
    for (let o = 0; o < this.obstacles; o++) if (Math.hypot(this.ox[o]! - cx, this.oz[o]! - cz) < 15) return;
    const heading = Math.atan2(x[k]! - x[k + 1]!, z[k]! - z[k + 1]!);
    // Close by it has to be hidden. Far away it only makes sense where the player looks down an open road.
    if (!anywhere && this.visible(cx, cz, heading) !== far) return;

    this.state[i] = Driving;
    this.edge[i] = id;
    this.previous[i] = -1;
    this.setRoute(net, i, -1);
    this.s[i] = s;
    this.v[i] = speed;
    this.acc[i] = 0;
    this.waiting[i] = 0;
    this.still[i] = 0;
    this.driftX[i] = 0;
    this.driftZ[i] = 0;
    this.offset[i] = 0;
    this.swing[i] = 0;
    this.twist[i] = 0;
    this.eager[i] = eager;
    this.headway[i] = 1 + this.rand() * 0.6;
    const c = this.cars[i]!;
    c.active = true;
    c.serial++;
    c.hazards = c.broken = false;
    c.steer = 0;
    c.paint = PAINTS[Math.floor(this.rand() * PAINTS.length)]!;
    this.chooseWay(net, i);
    this.plan(net, i);
    this.pose(net, i, 0);
  }
}

let current: Simulation | null = null;

/**
 * Traffic on the loaded cells. Fills `runtime.traffic` once and keeps those objects for as long as it lives. The network
 * is built in a worker, so the streets of a cell stay empty for a moment after it arrives.
 */
export function createTraffic(seed = 1859): Traffic {
  const simulation = new Simulation(groundHeight, seed);
  current = simulation;
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Network>) => simulation.adopt(data);
  const { sights, sight, roads, road } = simulation;
  const unsubscribe = cells.subscribe({
    arrive({ id, traffic }) {
      if (!traffic) return;
      const { sight: buildings, buffers: _, ...source } = traffic;
      sights.set(id, buildings);
      sight.forget();
      roads.set(id, source.road);
      road.forget();
      worker.postMessage({ add: id, source, known: useCells.getState().known } satisfies Order);
    },
    leave({ id }) {
      sights.delete(id);
      sight.forget();
      simulation.mendSignals(id);
      roads.delete(id);
      road.forget();
      worker.postMessage({ remove: id } satisfies Order);
    },
  });
  const stopListening = onRestoreStreet(() => simulation.restore());
  const shared = syncTraffic(runtime.traffic, simulation);
  return {
    step: (dt) => shared.step(dt),
    suspend: (slot) => simulation.suspend(slot),
    release: (slot, knock) => {
      simulation.release(slot, knock);
      shared.impact(slot, knock ?? 0);
    },
    dispose() {
      unsubscribe();
      stopListening();
      shared.dispose();
      worker.terminate();
      if (current === simulation) current = null;
    },
  };
}

/** What a signal shows right now: the one at this index of `streets.signals` of a cell. */
export function signalPhase(cell: CellId, index: number): (typeof PHASES)[number] {
  return current?.shows(cell, index) ?? "red";
}

/** Tells traffic that a signal has been knocked down, or stands again. A cell that comes back starts whole. */
export function breakSignal(cell: CellId, index: number, broken: boolean): void {
  current?.breakSignal(cell, index, broken);
}
