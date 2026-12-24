import type RapierModule from "@dimforge/rapier3d-compat";
import { PERSON } from "../contracts";
import type { CellId, DrivingEvent, EventRun, Runtime, TrafficCar } from "../contracts";
import type { CarSpec } from "./carSpecs";
import type { CellPhysics } from "./physics/cellPhysics";
import { Street } from "../destruction/street";
import type { Striker } from "../destruction/street";
import { Contacts } from "./physics/contacts";
import { GROUPS, headingQuaternion } from "./physics/colliders";
import type { GroundHeight, Rapier } from "./physics/colliders";
import type { Focus } from "./flight";
import { EventRunner } from "./eventRunner";
import type { EventSignal } from "./eventRunner";
import { ParkedBodies } from "./physics/parkedBodies";
import type { EventRecord } from "./records";
import { StaticWorld } from "./physics/staticWorld";
import type { MapCell } from "./physics/staticWorld";
import type { WaterLevel } from "./wading";
import { StreetIndex } from "./streetIndex";
import { SurfaceMap } from "./surfaceMap";
import { TrafficBodies } from "./physics/trafficBodies";
import type { TrafficControl } from "./physics/trafficBodies";
import { Vehicle } from "./vehicle";
import { profile, record } from "../profile";
import type { DriveControls } from "./vehicle";
import { Walker } from "./walker";
import type { WalkControls } from "./walker";

export const STEP = 1 / 120;
const MAX_STEPS = 8;
const DOOR_REACH = 2.6;
/** Front door, along the car from its origin towards the bonnet. */
const DOOR_ALONG = 0.15;
/** The driver steps out below the first speed; up to the second, asking to get out stops the car first, m/s. */
const EXIT_SPEED = 0.3;
const STOP_SPEED = 12 / 3.6;
const ENTER_SPEED = 1.5;
/** Room between the bodywork and the middle of whoever steps out. */
const BESIDE = PERSON.radius + 0.2;
/** Where the driver may step out, in order of preference: side, 0 being behind the car, and how far along it. */
const EXITS = [
  [-1, DOOR_ALONG],
  [1, DOOR_ALONG],
  [-1, -1.3],
  [1, -1.3],
  [0, 0],
] as const;
const SEAT_HEIGHT = 0.35;
/** Where a jump may land when its spot is taken, metres along the street, in order of preference. */
const LANDINGS = [0, 3, -3, 6, -6, 9, -9] as const;
/** A jump clears wrecks within this distance, metres. */
const LANDING_REACH = 12;
/** Offsets [right, forward] to try when another car does not fit where the last one stood, nearest first, metres. */
const SWAP_SPOTS = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2, 2, -2, 3, -3, 4, -4]
  .flatMap((right) =>
    [0, 0.3, -0.3, 0.6, -0.6, 1, -1, 1.6, -1.6, 2.5, -2.5, 4, -4].map((ahead) => [right, ahead] as const),
  )
  .sort((a, b) => Math.hypot(...a) - Math.hypot(...b));

/** One step in so many may hand over a piece of the static world: one per frame, or a few when frames are long. */
const STEPS_PER_PIECE = 3;
/** The car is slowed at this rate, m/s2, to stop this many metres short of ground that is still loading. */
const LATE_BRAKING = 9;
const LATE_MARGIN = 6;
const LATE_STRIDE = 3;
/** Before the barriers at the end of a street it is slowed this hard, m/s2, to meet them at no more than this, m/s. */
const BARRIER_BRAKING = 14;
const BARRIER_SPEED = 2.5;
/** Added to the height of a car that is set down a little further on: the street may climb there, metres. */
const SLOPE_ROOM = 1;
/** No car is set down in water deeper than this, metres, and out of it the street may be this far away. */
const FORD = 0.3;
const SHORE = 250;
/** Nearer than this, ground needs its colliders; beyond, it is enough that its cell is loaded. */
const LATE_NEAR = 40;

/** Someone who comes down on foot is set on the pavement if there is any this near, or else on anything, metres. */
const PAVEMENT_REACH = 14;
const STANDING_REACH = 45;
/** Higher than any roof. */
const SKY = 150;

export interface Controls extends DriveControls, WalkControls {}

export interface Pose {
  x: number;
  z: number;
  heading: number;
  /** Bridges higher than this do not count as its ground. Without it, it is on top of any bridge. */
  y?: number;
}

export type Action = "enter" | "exit";

/**
 * What came of the action key: the action itself, "blocked" when there is no room to get out, "stopping" when the car
 * brakes first and `onLeave` tells the rest, "moving" when it goes too fast for that, or null when nothing applies.
 */
export type Interaction = Action | "blocked" | "stopping" | "moving" | null;

/** The map as the simulation needs it, all in map coordinates. */
export interface SimulationMap {
  /** All its cells. The world ends at an invisible wall where there is no neighbour. */
  cells: readonly CellId[];
  /** Those that are loaded already. The one with the start has to be among them. */
  loaded: Iterable<MapCell>;
  groundHeight: GroundHeight;
  waterLevel?: WaterLevel;
}

/** Everything that is interpolated between two physics steps. */
interface Snapshot {
  carPosition: [number, number, number];
  carRotation: [number, number, number, number];
  drop: number[];
  spin: number[];
  steer: number[];
  personPosition: [number, number, number];
  personHeading: number;
  traffic: TrafficCar[];
}

const snapshot = (): Snapshot => ({
  carPosition: [0, 0, 0],
  carRotation: [0, 0, 0, 1],
  drop: [0, 0, 0, 0],
  spin: [0, 0, 0, 0],
  steer: [0, 0, 0, 0],
  personPosition: [0, 0, 0],
  personHeading: 0,
  traffic: [],
});

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * World.step without the search for bodies and colliders that a tearing soft body may have added. It has to look at
 * every collider of the city, takes thirty times as long as the simulation itself, and there are no soft bodies here.
 */
function advanceWorld(w: RapierModule.World) {
  w.physicsPipeline.step(
    w.gravity,
    w.integrationParameters,
    w.islands,
    w.broadPhase,
    w.narrowPhase,
    w.bodies,
    w.colliders,
    w.softBodies,
    w.impulseJoints,
    w.multibodyJoints,
    w.ccdSolver,
  );
}

export class Simulation {
  readonly physics: RapierModule.World;
  /** The car in use. */
  vehicle: Vehicle;
  readonly walker: Walker;
  readonly streets = new StreetIndex();
  readonly surfaces = new SurfaceMap();
  readonly ground: StaticWorld;
  mode: "foot" | "car" = "car";
  /** Set while the player's body waits, out of the world, and the drone flies: where the ground has to be ready. */
  away: Focus | null = null;
  event: EventRunner | null = null;
  /** Told about countdown beats, checkpoints and the finish, inside the physics step. */
  onSignal: (signal: EventSignal) => void = () => undefined;
  /** Told how it went when the driver gets out after the car had to stop first. */
  onLeave: (done: "exit" | "blocked") => void = () => undefined;
  onVehicles?: (vehicle: Vehicle, traffic: readonly TrafficCar[]) => void;
  /** Traffic as it should be drawn this frame, interpolated like everything else. */
  readonly trafficView: TrafficCar[] = [];
  /** Hardest knock the car took since the caller last cleared it, m/s. */
  impact = 0;
  /** The car is stopping for the driver to get out. */
  private leaving = false;
  /** Traffic and the clock of an event stand still while a car that has just been set down finds its rest. */
  private settling = false;
  private accumulator = 0;
  private previous = snapshot();
  private current = snapshot();
  /** Hides the instant height change of a kerb from the rendered figure. */
  private stepOffset = 0;
  private readonly groundHeight: GroundHeight;
  private readonly waterLevel: WaterLevel;
  private readonly capsule: RapierModule.Capsule;
  private readonly ball: RapierModule.Ball;
  private footprint: RapierModule.Cuboid;
  /** The cars used so far. All but one are out of the world. */
  private readonly garage = new Map<CarSpec, Vehicle>();
  private readonly upright = { x: 0, y: 0, z: 0, w: 1 };
  private readonly traffic: TrafficBodies | null;
  private readonly parked: ParkedBodies;
  private readonly contacts: Contacts;
  /** What gives way when it is hit. */
  readonly street: Street;
  private striker: Striker | null = null;
  private readonly from = { x: 0, z: 0 };
  private readonly parkedControls: DriveControls = { forward: 0, back: 0, steer: 0, handbrake: true, keys: true };

  constructor(
    private readonly R: Rapier,
    map: SimulationMap,
    start: Pose,
    spec: CarSpec,
    private readonly trafficCars: TrafficCar[] = [],
    trafficControl?: TrafficControl,
  ) {
    this.groundHeight = map.groundHeight;
    this.waterLevel = map.waterLevel ?? (() => -Infinity);
    this.physics = new R.World({ x: 0, y: -9.81, z: 0 });
    this.physics.timestep = STEP;
    this.physics.maxCcdSubsteps = 2;
    this.ground = new StaticWorld(R, this.physics, map.cells);
    this.street = new Street(R, this.physics, this.ground, map.groundHeight);
    this.parked = new ParkedBodies(R, this.physics, this.ground, map.groundHeight);
    for (const cell of map.loaded) this.addCell(cell);
    this.vehicle = this.fetch(spec);
    this.vehicle.setPresent(true);
    this.walker = new Walker(R, this.physics, this.waterLevel);
    this.traffic = trafficControl
      ? new TrafficBodies(R, this.physics, trafficCars, trafficControl, map.groundHeight)
      : null;
    this.contacts = new Contacts(this.physics, this.ground, this.surfaces, this.traffic, this.parked);
    this.capsule = new R.Capsule(PERSON.height / 2 - PERSON.radius, PERSON.radius);
    this.ball = new R.Ball(0.2);
    this.footprint = this.outline();

    this.placeCar(start);
    this.vehicle.setOccupied(true);
    this.walker.setActive(false);
    // Builds the query structures and lets the suspension settle under the car.
    for (let i = 0; i < 180; i++) this.step(idleControls);
    this.impact = 0;
    this.syncSnapshots();
  }

  dispose() {
    this.street.dispose();
    this.physics.free();
  }

  addCell(cell: MapCell) {
    const { id, x, z, physics } = cell;
    this.ground.add(cell);
    this.street.addCell(id, x, z, physics.props);
    this.parked.forget([]);
    this.surfaces.set(x, z, physics.surfaces);
    this.streets.add(id, physics.streets, x, z);
  }

  removeCell({ id, x, z }: { id: CellId; x: number; z: number }) {
    this.parked.forget(this.ground.parkedIn(id));
    this.street.removeCell(id);
    this.ground.remove(id);
    this.surfaces.set(x, z, null);
    this.streets.remove(id);
  }

  /** Puts every parked car that has been knocked away back in its bay. */
  restoreParked() {
    this.parked.restore();
  }

  /** Has the ground around a point ready before anything is set down there. */
  prepare(x: number, z: number) {
    // New colliders only answer to rays and shapes after a step.
    if (this.ground.ensure(x, z)) advanceWorld(this.physics);
  }

  private outline(): RapierModule.Cuboid {
    const { width, length } = this.vehicle.size;
    return new this.R.Cuboid(width / 2 + 0.15, 0.45, length / 2 + 0.2);
  }

  /** The car of that kind, out of the world. */
  private fetch(spec: CarSpec): Vehicle {
    let vehicle = this.garage.get(spec);
    if (!vehicle) {
      vehicle = new Vehicle(this.R, this.physics, this.surfaces, spec, this.waterLevel);
      vehicle.setPresent(false);
      this.garage.set(spec, vehicle);
      // A body that appears in the same step in which another one leaves would stay disabled for good.
      advanceWorld(this.physics);
    }
    return vehicle;
  }

  /** Puts another car, at rest, where the player's car stands, or as near to it as it fits. */
  swapCar(spec: CarSpec) {
    const old = this.vehicle;
    if (spec === old.spec) return;
    const next = this.fetch(spec);
    const { heading } = old;
    const { easy } = old;
    const { manual } = old.drivetrain;
    const held = old.held && !this.leaving;
    this.leaving = false;
    old.held = false;
    old.setPresent(false);
    this.vehicle = next;
    this.vehicle.setPresent(true);
    this.vehicle.drivetrain.manual = manual;
    this.vehicle.easy = easy;
    this.vehicle.held = held;
    this.vehicle.setOccupied(this.mode === "car");
    this.footprint = this.outline();
    this.placeCar(this.findRoom(this.whereItIs(old)));
    this.settle();
  }

  private whereItIs({ position: { x, y, z }, heading }: Vehicle): Pose {
    return { x, y: y + SLOPE_ROOM, z, heading };
  }

  /** The street found last, on its own level: over the bridge if it is one, below it if not. */
  private streetPose(): Pose {
    const { x, z, heading, raised } = this.streets.hit;
    return { x, y: raised ? Infinity : -Infinity, z, heading };
  }

  private heightAt({ x, z, y = Infinity }: Pose): number {
    return this.groundHeight(x, z, y);
  }

  /** The nearest place where the car in use fits, as good as beside `x`, `z` or else on the street next to it. */
  private findRoom(wanted: Pose): Pose {
    const { y, heading } = wanted;
    const { x, z } = this.ground.outOfDeadEnd(wanted.x, wanted.z);
    this.prepare(x, z);
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    for (const [right, ahead] of SWAP_SPOTS) {
      const pose = { x: x + cos * right - sin * ahead, y, z: z - sin * right - cos * ahead, heading };
      if (this.isClear(pose)) return pose;
    }
    const reach = this.waterLevel(x, z) > this.heightAt({ x, y, z, heading }) + FORD ? SHORE : 40;
    return (this.streets.nearest(x, z, reach, "drivable") && this.landing(this.streetPose())) || { x, y, z, heading };
  }

  /** The first free spot along the street from `pose`, or null when there is none. */
  private landing({ x, y, z, heading }: Pose): Pose | null {
    this.prepare(x, z);
    for (const along of LANDINGS) {
      const pose = { x: x - Math.sin(heading) * along, y, z: z - Math.cos(heading) * along, heading };
      if (this.isClear(pose)) return pose;
    }
    return null;
  }

  /** Brings the car to a stop if need be. True once nothing moves and the drone may take off. */
  standStill(): boolean {
    const { vehicle, walker } = this;
    if (this.mode === "foot") return walker.grounded || walker.floating;
    if (this.leaving) return false;
    vehicle.held = Math.abs(vehicle.speed) >= EXIT_SPEED;
    return !vehicle.held;
  }

  /** Takes car and person out of the world where they stand: there will be no ground under them. */
  leaveBody(focus: Focus) {
    const { vehicle, walker } = this;
    this.away = focus;
    this.parked.settleAll();
    vehicle.setPresent(false);
    vehicle.squeal = vehicle.scrabble = vehicle.rumble = 0;
    for (const wheel of vehicle.wheels) wheel.scrub = wheel.heat = 0;
    if (this.mode === "car") return;
    const { x, y, z } = walker.position;
    walker.place(x, y, z, walker.heading);
    walker.setActive(false);
    this.stepOffset = 0;
    this.syncSnapshots();
  }

  /** The player is back where the body waits. The cell has to be loaded. */
  returnToBody() {
    this.away = null;
    const { x, z } = this.mode === "car" ? this.vehicle.position : this.walker.position;
    this.prepare(x, z);
    // Whoever comes down on foot may be far from the car: it waits on until there is ground under it.
    if (this.mode === "car") this.vehicle.setPresent(true);
    this.walker.setActive(this.mode === "foot");
  }

  /** Moves the body that waits: the car as in a jump, the person to the spot itself. */
  moveBody(pose: Pose) {
    const focus = this.away;
    this.returnToBody();
    if (this.mode === "car") this.jump(pose);
    else this.placePerson(pose);
    this.stepOffset = 0;
    this.syncSnapshots();
    if (focus) this.leaveBody(focus);
  }

  /** The nearest open ground with room for a person, on the pavement rather than on the road. */
  standNear(x: number, z: number, heading: number): Pose | null {
    this.prepare(x, z);
    const { physics, ground, surfaces, capsule, upright } = this;
    const ray = new this.R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    let road: Pose | null = null;
    for (let r = 0; r <= STANDING_REACH; r += 1.5) {
      if (road && r > PAVEMENT_REACH) break;
      const count = Math.max(1, Math.round((2 * Math.PI * r) / 2.5));
      for (let i = 0; i < count; i++) {
        const angle = (2 * Math.PI * i) / count;
        const pose = { x: x + Math.cos(angle) * r, z: z + Math.sin(angle) * r, heading };
        const paved = surfaces.at(pose.x, pose.z).grip === 1;
        if ((paved && road) || ground.isOutside(pose.x, pose.z) || ground.isMissing(pose.x, pose.z, true)) continue;
        const y = this.heightAt(pose);
        if (ground.isShutIn(pose.x, pose.z) || this.waterLevel(pose.x, pose.z) > y) continue;
        ray.origin = { x: pose.x, y: y + SKY, z: pose.z };
        const hit = physics.castRay(ray, SKY + 1, true, undefined, GROUPS.drone);
        // Anything above the ground is a roof, a car or a bench.
        if (!hit || hit.timeOfImpact < SKY - 0.2) continue;
        const at = { x: pose.x, y: y + PERSON.height / 2 + 0.15, z: pose.z };
        if (physics.intersectionWithShape(at, upright, capsule, undefined, GROUPS.person)) continue;
        if (!paved) return pose;
        road = pose;
      }
    }
    return road;
  }

  /** Lets the suspension settle before anyone sees the car. */
  private settle() {
    this.settling = true;
    for (let i = 0; i < 80; i++) this.step(idleControls);
    this.settling = false;
    this.impact = 0;
    this.syncSnapshots();
  }

  private placeCar(pose: Pose) {
    const { x, z, heading } = pose;
    if (this.leaving) this.leaving = this.vehicle.held = false;
    this.prepare(x, z);
    this.traffic?.makeWay(x, z, this.vehicle.size.length);
    this.vehicle.place(x, this.heightAt(pose) + 0.05, z, heading);
  }

  /** Puts the player in the car on the starting line and begins the countdown. */
  startEvent(event: DrivingEvent, run: EventRun, best: EventRecord | null) {
    if (this.mode === "foot") this.takeWheel();
    this.event = new EventRunner(event, run, best);
    this.placeCar(event.start);
    this.vehicle.held = true;
    this.syncSnapshots();
  }

  /** Back to driving freely, wherever the car is. */
  leaveEvent() {
    this.event = null;
    this.vehicle.held = false;
  }

  private placePerson(pose: Pose) {
    const { x, z, heading } = pose;
    this.prepare(x, z);
    this.walker.place(x, this.heightAt(pose) + 0.02, z, heading);
  }

  /** Moves whichever body the player controls, the car to the nearest place where it fits. The cell has to be loaded. */
  teleport(x: number, z: number, heading: number) {
    const pose = { ...this.ground.clamp(x, z), heading };
    if (this.mode === "car") this.placeCar(this.findRoom(pose));
    else this.placePerson(pose);
    this.stepOffset = 0;
    this.syncSnapshots();
  }

  /**
   * Drops whatever is going on and stands the car, with the player at the wheel, on the free spot nearest to `pose`.
   * The cell has to be loaded.
   */
  jump(pose: Pose) {
    this.leaveEvent();
    if (this.mode === "foot") this.takeWheel();
    this.traffic?.makeWay(pose.x, pose.z, this.vehicle.size.length, LANDING_REACH);
    this.placeCar(this.landing(pose) ?? this.findRoom(pose));
    this.settle();
  }

  private isClear(pose: Pose): boolean {
    const { x, z, heading } = pose;
    const height = this.heightAt(pose);
    if (this.ground.isShutIn(x, z) || this.waterLevel(x, z) > height + FORD) return false;
    // Low enough for a bench, high enough for the ground of a steep street.
    const at = { x, y: height + 0.8, z };
    return !this.physics.intersectionWithShape(
      at,
      headingQuaternion(heading),
      this.footprint,
      undefined,
      GROUPS.footprint,
    );
  }

  /**
   * During an event, back to the last checkpoint. Otherwise stands the car up again on the nearest carriageway, or on
   * the spot when there is none within reach.
   */
  resetCar() {
    const { vehicle, streets, event } = this;
    if (event && event.phase !== "finished") {
      const { x, y, z, heading } = event.lastCheckpoint;
      this.placeCar(this.findRoom({ x, y: y + SLOPE_ROOM, z, heading }));
      this.syncSnapshots();
      return;
    }
    const here = this.whereItIs(vehicle);
    const onBridge = this.heightAt(here) - this.groundHeight(here.x, here.z) > 1;
    // From a bridge never down to the street below it.
    const reach = vehicle.wading.depth > FORD ? SHORE : 25;
    if (streets.nearest(here.x, here.z, reach, "drivable") && (streets.hit.raised || !onBridge)) {
      const pose = this.streetPose();
      if (Math.cos(pose.heading - here.heading) < 0) pose.heading += Math.PI;
      this.placeCar(this.findRoom(pose));
    } else this.placeCar(here);
    this.syncSnapshots();
  }

  /** What the action key would do right now. */
  get action(): Action | null {
    const { vehicle, walker } = this;
    if (this.event || this.away) return null;
    if (this.mode === "car") return Math.abs(vehicle.speed) < STOP_SPEED ? "exit" : null;
    if (Math.abs(vehicle.speed) > ENTER_SPEED || vehicle.up.y < 0.7) return null;
    const { position: car, right, forward } = vehicle;
    const dx = walker.position.x - car.x - forward.x * DOOR_ALONG;
    const dz = walker.position.z - car.z - forward.z * DOOR_ALONG;
    if (Math.abs(walker.position.y - car.y) > 1.5) return null;
    const half = vehicle.size.width / 2;
    const left = Math.hypot(dx + right.x * half, dz + right.z * half);
    const other = Math.hypot(dx - right.x * half, dz - right.z * half);
    return Math.min(left, other) <= DOOR_REACH ? "enter" : null;
  }

  interact(): Interaction {
    const { action, vehicle, mode } = this;
    if (action === "enter") {
      this.takeWheel();
      return action;
    }
    if (action !== "exit") return mode === "car" && !this.event ? "moving" : null;
    if (Math.abs(vehicle.speed) < EXIT_SPEED) return this.leaveCar();
    this.leaving = vehicle.held = true;
    return "stopping";
  }

  private leaveCar(): "exit" | "blocked" {
    const { vehicle, walker } = this;
    const spot = this.findExit();
    if (!spot) return "blocked";
    this.mode = "foot";
    vehicle.setOccupied(false);
    walker.setActive(true);
    walker.place(spot.x, spot.y, spot.z, spot.heading);
    this.stepOffset = 0;
    this.capture(this.previous);
    this.capture(this.current);
    return "exit";
  }

  private takeWheel() {
    this.mode = "car";
    this.walker.setActive(false);
    this.vehicle.setPresent(true);
    this.vehicle.setOccupied(true);
  }

  private findExit(): { x: number; y: number; z: number; heading: number } | null {
    const { physics, vehicle, upright } = this;
    const { position: car, right, forward } = vehicle;
    const centreHeight = PERSON.height / 2;
    const { width, length } = vehicle.size;
    for (const [door, at] of EXITS) {
      const side = door * (width / 2 + BESIDE);
      const along = door === 0 ? -length / 2 - BESIDE : at;
      const dx = right.x * side + forward.x * along;
      const dz = right.z * side + forward.z * along;
      // Nothing may stand between the seat and the spot...
      const inside = { x: car.x + forward.x * along * 0.5, y: car.y + 1, z: car.z + forward.z * along * 0.5 };
      const reach = { x: car.x + dx - inside.x, y: 0, z: car.z + dz - inside.z };
      const wall = physics.castShape(inside, upright, reach, this.ball, 0, 1, true, undefined, GROUPS.person);
      if (wall) continue;
      // ...and a person dropped onto it has to land near the car's own level.
      const from = { x: car.x + dx, y: car.y + 0.7 + centreHeight, z: car.z + dz };
      const fall = physics.castShape(
        from,
        upright,
        { x: 0, y: -1, z: 0 },
        this.capsule,
        0,
        2.5,
        true,
        undefined,
        GROUPS.person,
      );
      if (!fall || fall.time_of_impact < 0.3) continue;
      const outward = door === 0 ? vehicle.heading + Math.PI : vehicle.heading - door * (Math.PI / 2);
      return { x: from.x, y: car.y + 0.7 - fall.time_of_impact + 0.01, z: from.z, heading: outward };
    }
    return null;
  }

  /** @param stream whether this step may hand over a piece of the static world. */
  step(controls: Controls, stream = true) {
    const { vehicle, walker, physics, event, from, ground, away } = this;
    if (away) {
      if (stream && away.low) ground.follow(away.x, away.z, away.vx, away.vz);
      this.traffic?.update(STEP, null);
      advanceWorld(physics);
      this.traffic?.afterStep(STEP);
      this.street.afterStep(STEP, away.x, away.z);
      return;
    }
    const driving = this.mode === "car";
    from.x = vehicle.position.x;
    from.z = vehicle.position.z;
    if (stream) {
      if (driving) ground.follow(from.x, from.z, vehicle.velocity.x, vehicle.velocity.z);
      else ground.follow(walker.position.x, walker.position.z, 0, 0);
    }
    if (!vehicle.present && !ground.isMissing(from.x, from.z, true)) vehicle.setPresent(true);
    this.holdBack();
    if (!this.settling) {
      if (this.traffic) {
        const start = profile ? performance.now() : 0;
        this.traffic.update(STEP, vehicle);
        if (profile) record(profile.traffic, start);
      }
      this.parked.update(STEP, vehicle);
    }
    vehicle.update(STEP, !driving ? this.parkedControls : this.leaving ? idleControls : controls);
    if (!driving) {
      const { x, y: before, z } = walker.position;
      const wasGrounded = walker.grounded;
      walker.update(STEP, controls, vehicle);
      if (ground.isMissing(walker.position.x, walker.position.z, true)) walker.place(x, before, z, walker.heading);
      if (wasGrounded && walker.grounded) this.stepOffset -= walker.position.y - before;
      this.stepOffset *= Math.exp(-STEP * 16);
    }
    if (!this.settling) {
      this.street.strike(this.asStriker(vehicle), STEP);
      this.traffic?.eachWreck(this.strikeWithWreck);
      this.onVehicles?.(vehicle, this.trafficCars);
    }
    advanceWorld(physics);
    vehicle.afterStep(STEP);
    this.street.afterStep(STEP, driving ? from.x : walker.position.x, driving ? from.z : walker.position.z);
    if (!this.settling) {
      this.traffic?.afterStep(STEP);
      this.parked.afterStep(STEP, vehicle);
      this.contacts.report(STEP, vehicle);
    }
    this.impact = Math.max(this.impact, vehicle.impact);
    if (event && !this.settling) {
      const signal = event.step(STEP, from, vehicle.position, vehicle.speed, vehicle.impact);
      vehicle.held = event.phase === "countdown";
      if (signal) this.onSignal(signal);
    }

    if (this.leaving && Math.abs(vehicle.speed) < EXIT_SPEED) {
      this.leaving = vehicle.held = false;
      this.onLeave(this.leaveCar());
    }

    if (vehicle.needsRecovery || vehicle.position.y < ground.lowestAt(vehicle.position.x, vehicle.position.z) - 3) {
      this.placeCar(this.whereItIs(vehicle));
    }
    if (!driving && walker.position.y < ground.lowestAt(walker.position.x, walker.position.z) - 3) {
      const { x, y, z } = walker.position;
      this.placePerson({ x, y: y + SLOPE_ROOM, z, heading: walker.heading });
    }
  }

  private readonly strikeWithWreck = (wreck: Striker) => this.street.strike(wreck, STEP);

  private asStriker({ body, size, mass, spec, heading }: Vehicle): Striker {
    if (this.striker?.rigid !== body) {
      this.striker = {
        body: "player",
        index: -1,
        rigid: body,
        heading,
        halfWidth: size.width / 2,
        halfLength: size.length / 2,
        mass,
        inertia: spec.inertia.y,
      };
    }
    this.striker.heading = heading;
    return this.striker;
  }

  /** Slows the car before barriers, and stops it gently before ground that is still loading until it is there. */
  private holdBack() {
    const { vehicle, ground } = this;
    const { x: vx, z: vz } = vehicle.velocity;
    const speed = Math.hypot(vx, vz);
    if (speed < 0.01) return;
    const { x, z } = vehicle.position;
    const dx = vx / speed;
    const dz = vz / speed;
    const stopping = (speed * speed) / (2 * BARRIER_BRAKING) + vehicle.size.length;
    const barrier = ground.toBarrier(x, vehicle.position.y, z, dx, dz, stopping) - vehicle.size.length / 2;
    if (barrier < stopping)
      vehicle.slowTo(Math.sqrt(BARRIER_SPEED ** 2 + 2 * BARRIER_BRAKING * Math.max(0, barrier)), STEP);
    const reach = (speed * speed) / (2 * LATE_BRAKING) + LATE_MARGIN;
    let there = 0;
    let missing = LATE_STRIDE;
    while (!ground.isMissing(x + dx * missing, z + dz * missing, missing < LATE_NEAR)) {
      if (missing === reach) return;
      there = missing;
      missing = Math.min(reach, missing + LATE_STRIDE);
    }
    // To the centimetre, or the car would brake in jerks.
    while (missing - there > 0.01) {
      const middle = (there + missing) / 2;
      if (ground.isMissing(x + dx * middle, z + dz * middle, middle < LATE_NEAR)) missing = middle;
      else there = middle;
    }
    vehicle.slowTo(Math.sqrt(2 * LATE_BRAKING * Math.max(0, there - LATE_MARGIN)), STEP);
  }

  /** Advances by a frame's worth of fixed steps and writes the interpolated result to `runtime`. */
  advance(delta: number, controls: Controls) {
    this.accumulator = Math.min(this.accumulator + delta, STEP * MAX_STEPS);
    // The tolerance keeps a 60 Hz display on two steps per frame instead of alternating 1 and 3.
    for (let i = 0; this.accumulator >= STEP - 1e-6; i++) {
      this.accumulator -= STEP;
      this.step(controls, i % STEPS_PER_PIECE === 0);
      // Only the final two steps contribute to render interpolation.
      if (this.accumulator >= 2 * STEP - 1e-6) continue;
      const recycled = this.previous;
      this.previous = this.current;
      this.current = recycled;
      this.capture(recycled);
    }
  }

  private syncSnapshots() {
    this.capture(this.previous);
    this.capture(this.current);
    this.accumulator = 0;
  }

  private capture(s: Snapshot) {
    const { vehicle, walker } = this;
    const { position: p, rotation: q } = vehicle;
    s.carPosition[0] = p.x;
    s.carPosition[1] = p.y;
    s.carPosition[2] = p.z;
    s.carRotation[0] = q.x;
    s.carRotation[1] = q.y;
    s.carRotation[2] = q.z;
    s.carRotation[3] = q.w;
    for (let i = 0; i < 4; i++) {
      const wheel = vehicle.wheels[i]!;
      s.drop[i] = wheel.drop;
      s.spin[i] = wheel.spin;
      s.steer[i] = wheel.steer;
    }
    s.personPosition[0] = walker.position.x;
    s.personPosition[1] = walker.position.y + this.stepOffset;
    s.personPosition[2] = walker.position.z;
    s.personHeading = walker.heading;
    for (let i = 0; i < this.trafficCars.length; i++) {
      s.traffic[i] = Object.assign(s.traffic[i] ?? {}, this.trafficCars[i]);
    }
  }

  private publishTraffic(t: number) {
    const { previous, current, trafficView } = this;
    for (let i = 0; i < current.traffic.length; i++) {
      const a = previous.traffic[i]!;
      const b = current.traffic[i]!;
      const view = (trafficView[i] = Object.assign(trafficView[i] ?? {}, b));
      // A car that has just appeared somewhere else must not streak across the map.
      if (!a.active || !b.active || Math.abs(a.x - b.x) + Math.abs(a.z - b.z) > 4) continue;
      const turn = b.heading - a.heading;
      view.x = mix(a.x, b.x, t);
      view.y = mix(a.y, b.y, t);
      view.z = mix(a.z, b.z, t);
      view.heading = a.heading + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
      view.pitch = mix(a.pitch, b.pitch, t);
      view.spin = mix(a.spin, b.spin, t);
    }
  }

  publish(runtime: Runtime) {
    const { previous: a, current: b, vehicle, walker } = this;
    const t = Math.max(0, Math.min(1, this.accumulator / STEP));
    const { car, person } = runtime;
    for (let i = 0; i < 3; i++) car.position[i] = mix(a.carPosition[i]!, b.carPosition[i]!, t);
    const qa = a.carRotation;
    const qb = b.carRotation;
    const sign = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0 ? -1 : 1;
    let norm = 0;
    for (let i = 0; i < 4; i++) {
      const value = mix(qa[i]!, qb[i]! * sign, t);
      car.quaternion[i] = value;
      norm += value * value;
    }
    norm = 1 / Math.sqrt(norm);
    for (let i = 0; i < 4; i++) {
      car.quaternion[i]! *= norm;
      const wheel = car.wheels[i]!;
      wheel.drop = mix(a.drop[i]!, b.drop[i]!, t);
      wheel.spin = mix(a.spin[i]!, b.spin[i]!, t);
      wheel.steer = mix(a.steer[i]!, b.steer[i]!, t);
    }
    vehicle.writeState(car);
    this.publishTraffic(t);
    this.street.publish(t);

    runtime.displaced = this.parked.displaced;
    runtime.mode = this.away ? "fly" : this.mode;
    person.visible = this.mode === "foot";
    if (person.visible) {
      for (let i = 0; i < 3; i++) person.position[i] = mix(a.personPosition[i]!, b.personPosition[i]!, t);
      const turn = b.personHeading - a.personHeading;
      person.heading = a.personHeading + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
      person.speed = walker.speed;
      person.gait = walker.gait;
    } else {
      person.position[0] = car.position[0];
      person.position[1] = car.position[1] + SEAT_HEIGHT;
      person.position[2] = car.position[2];
      person.heading = vehicle.heading;
      person.speed = 0;
      person.gait = "idle";
    }
  }
}

export const idleControls: Controls = {
  forward: 0,
  back: 0,
  steer: 0,
  handbrake: false,
  keys: true,
  moveX: 0,
  moveY: 0,
  run: false,
  jump: false,
  viewYaw: 0,
};
