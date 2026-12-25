import { type CellId, type TrafficCar, runtime } from "@arraona/shared";
import { type Network, RoadMask, SightMask } from "@arraona/traffic";

import { Avoidance } from "../driving/avoidance";
import { Control } from "../driving/control";
import { Decisions } from "../driving/decisions";
import { Detours } from "../driving/detours";
import { Junctions } from "../driving/junctions";
import { Lanes } from "../driving/lanes";
import { Motion } from "../driving/motion";
import { Population } from "../driving/population";
import { PAINTS } from "../paints";
import { POOL, AHEAD, OBSTACLES } from "./constants";
import { Handover } from "./handover";
import { NetworkBinding } from "./network";
import { Perception } from "./obstacles";
import { Routing } from "./routing";
import { Signals } from "./signals";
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
  readonly fallen = new Map<CellId, Set<number>>();
  dark: Uint8Array = new Uint8Array(0);
  amberLeft = new Float32Array(0);
  readonly cars: TrafficCar[] = [];

  readonly state = new Uint8Array(POOL);
  readonly edge = new Int32Array(POOL).fill(-1);
  readonly previous = new Int32Array(POOL).fill(-1);
  readonly route = new Int32Array(POOL * AHEAD).fill(-1);
  /** Turning inside the roundabout, in radians, up to the end of the plan. */
  readonly circled = new Float32Array(POOL);
  /** Distance of the car's centre along its edge. */
  readonly s = new Float64Array(POOL);
  readonly v = new Float64Array(POOL);
  readonly acc = new Float64Array(POOL);
  /** Movement granted but not entered, and the one the car is still on with any part of its body. */
  readonly granted = new Int32Array(POOL).fill(-1);
  readonly occupied = new Int32Array(POOL).fill(-1);
  readonly waiting = new Float32Array(POOL);
  readonly still = new Float32Array(POOL);
  readonly atRed = new Uint8Array(POOL);
  /** Its way through the junction ends in a full street or at the player, so nobody needs to give way to it. */
  readonly noRoom = new Uint8Array(POOL);
  readonly eager = new Float32Array(POOL);
  readonly headway = new Float32Array(POOL);
  /** Offset from the lane left over from a collision, fading out. */
  readonly driftX = new Float32Array(POOL);
  readonly driftZ = new Float32Array(POOL);

  /** Movement out of a lane beside it that the driver wants to take, -1 when its own lane will do. */
  readonly aim = new Int32Array(POOL).fill(-1);
  /** Moving over: metres to the right of the new lane where it began, metres driven since and metres it takes. */
  readonly offset = new Float32Array(POOL);
  readonly shifted = new Float32Array(POOL);
  readonly span = new Float32Array(POOL);
  /** Lane it is leaving, while it still fills it, and the distance along it. */
  readonly ghost = new Int32Array(POOL).fill(-1);
  readonly ghostS = new Float64Array(POOL);
  readonly settled = new Float64Array(POOL);
  /** Heading left over from a crash, fading out as the car drives. */
  readonly twist = new Float32Array(POOL);

  /** When the crash was and when its driver tries to go on. */
  readonly crashed = new Float64Array(POOL);
  readonly resumes = new Float64Array(POOL);
  /** Whether a car that will not move by itself is in the way, and metres to it. */
  readonly blocked = new Uint8Array(POOL);
  readonly blockedAt = new Float32Array(POOL);
  /** Way round it: metres aside, 0 when there is none, metres driven, metres to swing out or back, and in between. */
  readonly swing = new Float32Array(POOL);
  readonly swung = new Float32Array(POOL);
  readonly swingOver = new Float32Array(POOL);
  readonly swingHold = new Float32Array(POOL);

  /** Everything that is not on a lane: the player, on wheels and on foot, crashed cars and those on their way round one. */
  readonly ox = new Float64Array(OBSTACLES);
  readonly oz = new Float64Array(OBSTACLES);
  readonly oy = new Float64Array(OBSTACLES);
  readonly ovx = new Float64Array(OBSTACLES);
  readonly ovz = new Float64Array(OBSTACLES);
  readonly or = new Float64Array(OBSTACLES);
  /** Slot of the car it belongs to, `Player` or `Parked`. */
  readonly owner = new Int32Array(OBSTACLES);
  obstacles = 0;
  /** Zebra the player walks on or is about to, -1 for none. */
  zebra = -1;

  /** The player has moved to another place and the streets there are still empty. */
  deserted = false;
  pendingTakeover = false;
  jumped = false;
  clock = 0;
  tick = 0;
  playerX = Infinity;
  playerZ = Infinity;
  // Results of `locate`, `follow` and `project`, kept here so none of them allocates.
  px = 0;
  py = 0;
  pz = 0;
  dx = 0;
  dz = 0;
  pull = 0;
  along = 0;
  aside = 0;
  readonly swingX = new Float64Array(64);
  readonly swingZ = new Float64Array(64);

  constructor(
    readonly height: (x: number, z: number) => number,
    public random: number,
  ) {
    runtime.traffic.length = 0;
    for (let i = 0; i < POOL; i++) {
      const car: TrafficCar = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        heading: 0,
        pitch: 0,
        speed: 0,
        spin: 0,
        steer: 0,
        braking: false,
        indicator: 0,
        hazards: false,
        broken: false,
        serial: 0,
        paint: PAINTS[0]!,
      };
      this.cars.push(car);
      runtime.traffic.push(car);
    }
  }

  readonly handover = new Handover(this);
  readonly network = new NetworkBinding(this);
  readonly perception = new Perception(this);
  readonly routing = new Routing(this);
  readonly signals = new Signals(this);
  readonly avoidance = new Avoidance(this);
  readonly control = new Control(this);
  readonly decisions = new Decisions(this);
  readonly detours = new Detours(this);
  readonly junctions = new Junctions(this);
  readonly lanes = new Lanes(this);
  readonly motion = new Motion(this);
  readonly population = new Population(this);
  /** Hands the car to the physics: its pose is no longer written here and the others drive around it as it stands. */
  suspend(slot: number) {
    this.handover.suspend(slot);
  }
  /**
   * Takes it back. `knock` is the largest change of speed of the crash, in m/s; after a mere brush the car drives on at
   * once. A light one keeps the driver there for some seconds; from `WRECKING` on the car is broken. One that cannot get back
   * to its lane stays put and vanishes out of sight.
   */
  release(slot: number, knock = 0) {
    this.handover.release(slot, knock);
  }
  /** Apply the leader snapshot, extrapolating only the elapsed interval. */
  followTraffic(cars: readonly TrafficCar[], elapsed: number) {
    this.handover.followTraffic(cars, elapsed);
  }
  /** Restore lane ownership after following another player's traffic. */
  takeOver() {
    this.handover.takeOver();
  }
  /** Apply a reported collision to the matching pooled car. */
  remoteImpact(slot: number, car: TrafficCar, knock: number) {
    this.handover.remoteImpact(slot, car, knock);
  }
  /** Changes to the network of another set of cells. Every car stays exactly where it is. */
  adopt(net: Network) {
    this.network.adopt(net);
  }
  /** Knocks a signal down or puts it back. Until all of them stand, the signals of its junction are out of work. */
  breakSignal(cell: CellId, index: number, broken: boolean) {
    this.signals.breakSignal(cell, index, broken);
  }
  /** Forget broken signals for the unloaded cell or the entire map. */
  mendSignals(cell?: CellId) {
    this.signals.mendSignals(cell);
  }
  /** Advances every car; call it once per physics step. */
  step(dt: number) {
    this.control.step(dt);
  }
  /** Clears away every car that has stopped after a crash and mends all signals. */
  restore() {
    this.control.restore();
  }
  /** Keep signal phases current while following a remote leader. */
  updateLights() {
    this.control.updateLights();
  }
}
