import type RapierModule from "@dimforge/rapier3d-compat";
import { CAR } from "../../contracts";
import type { CarSize } from "../../contracts";
import { FORESIGHT, createCarBody, dragWheels, outlinesMeet } from "../carBody";
import type { GroundHeight, Rapier } from "./colliders";
import { standOn } from "../spawn";
import type { ParkedCar } from "../spawn";
import type { StaticWorld } from "./staticWorld";
import type { Vehicle } from "../vehicle";

/** As many can be on the move at once. */
const POOL = 8;
/** Slower than this a car only bumps against a parked one, m/s. */
const HARD_HIT = 1;
/** Leaning on one this long with the throttle open shoves it along: nobody stays wedged in, seconds. */
const LEAN_TIME = 0.3;
const LEAN_THROTTLE = 0.25;
/** Cars this near are watched, and the list is made anew after this much travel, metres. */
const WATCH = 22;
const REVIEW = 8;
/** One that has lain still for this long stays where it is, seconds and m/s. */
const REST_TIME = 0.6;
const RESTING = 0.12;
/** Without ground under it a car is put to rest at once, metres from the player. */
const LEFT_BEHIND = 90;
/** Cars further above or below each other than this are on different levels of a bridge, metres. */
const LEVEL = 2;
/** Once the player is this far from it and from its bay, a displaced car goes back: it may be blocking a street, metres. */
const TIDY_BEYOND = 200;

export interface LooseCar {
  readonly body: RapierModule.RigidBody;
  readonly collider: RapierModule.Collider;
  /** Null while the body is spare. */
  car: ParkedCar | null;
  /** Velocity before the physics step. */
  readonly before: { x: number; y: number; z: number };
  /** Change of speed in the last step, m/s. */
  jolt: number;
  still: number;
}

type Bay = Pick<ParkedCar, "x" | "y" | "z" | "heading" | "pitch" | "roll">;

/** Parked cars that have been hit: they slide on a body of their own until they come to rest, and then stand there. */
export class ParkedBodies {
  readonly loose: readonly LooseCar[];
  private readonly near: ParkedCar[] = [];
  private nearX = NaN;
  private nearZ = NaN;
  private leaning = 0;
  /** Those that are no longer in their bays. */
  readonly displaced: ParkedCar[] = [];
  /** Where these stood before anyone hit them. */
  private readonly bays = new Map<ParkedCar, Bay>();
  private readonly at = { x: 0, y: 0, z: 0 };
  private readonly turn = { x: 0, y: 0, z: 0, w: 1 };
  private readonly velocity = { x: 0, y: 0, z: 0 };

  constructor(
    R: Rapier,
    physics: RapierModule.World,
    private readonly ground: StaticWorld,
    private readonly groundHeight: GroundHeight,
  ) {
    this.loose = Array.from({ length: POOL }, () => ({
      ...createCarBody(R, physics, R.RigidBodyType.Dynamic),
      car: null,
      before: { x: 0, y: 0, z: 0 },
      jolt: 0,
      still: 0,
    }));
  }

  /** Runs before the physics step. */
  update(dt: number, player: Vehicle) {
    const { position: p, velocity: v } = player;
    // NaN when the cars around may be others.
    if (!(Math.abs(p.x - this.nearX) + Math.abs(p.z - this.nearZ) < REVIEW)) {
      this.nearX = p.x;
      this.nearZ = p.z;
      this.tidy(p.x, p.z);
      this.near.length = 0;
      this.ground.parkedNear(p.x, p.z, WATCH + REVIEW, this.near);
    }
    let leansOn: ParkedCar | null = null;
    const pushing = player.throttle > LEAN_THROTTLE && Math.abs(player.speed) < HARD_HIT;
    const way = player.drivetrain.gear < 0 ? -1 : 1;
    const { forward } = player;
    const canHit = this.near.length > 0 && Math.hypot(v.x, v.z) >= HARD_HIT;
    for (const car of this.near) {
      if (car.loose || Math.abs(car.y - p.y) > LEVEL) continue;
      if (canHit && willMeet(car, p.x, p.z, player.heading, player.size, v.x, v.z)) this.setLoose(car);
      else if (
        pushing &&
        ((car.x - p.x) * forward.x + (car.z - p.z) * forward.z) * way > 0 &&
        outlinesMeet(car.x - p.x, car.z - p.z, car.heading, player.heading, player.size)
      )
        leansOn = car;
    }
    this.leaning = leansOn ? this.leaning + dt : 0;
    if (leansOn && this.leaning > LEAN_TIME) this.setLoose(leansOn);

    for (const slot of this.loose) {
      const { car, body, before } = slot;
      if (!car) continue;
      body.linvel(before);
      dragWheels(before, car.heading, 1, dt);
      body.setLinvel(before, true);
      if (Math.hypot(before.x, before.z) < HARD_HIT) continue;
      for (const other of this.near) {
        if (other === car || other.loose || Math.abs(other.y - car.y) > LEVEL) continue;
        if (willMeet(other, car.x, car.z, car.heading, CAR, before.x, before.z)) this.setLoose(other);
      }
    }
  }

  /** Runs after it. */
  afterStep(dt: number, player: Vehicle) {
    const { at, turn, velocity: v } = this;
    for (const slot of this.loose) {
      const { car, body, before } = slot;
      if (!car) continue;
      body.translation(at);
      body.rotation(turn);
      body.linvel(v);
      slot.jolt = Math.hypot(v.x - before.x, v.z - before.z);
      car.x = at.x;
      car.z = at.z;
      car.heading = 2 * Math.atan2(turn.y, turn.w);
      standOn(car, this.groundHeight);
      car.y = Math.max(car.y, at.y);
      slot.still = Math.hypot(v.x, v.z) < RESTING ? slot.still + dt : 0;
      const far = Math.abs(car.x - player.position.x) + Math.abs(car.z - player.position.z) > LEFT_BEHIND;
      if (slot.still > REST_TIME || far) this.settle(slot);
    }
  }

  private tidy(x: number, z: number) {
    for (let i = this.displaced.length - 1; i >= 0; i--) {
      const car = this.displaced[i]!;
      const bay = this.bays.get(car)!;
      if (car.loose || Math.hypot(car.x - x, car.z - z) < TIDY_BEYOND || Math.hypot(bay.x - x, bay.z - z) < TIDY_BEYOND)
        continue;
      Object.assign(car, bay);
      this.ground.settleParked(car);
      this.bays.delete(car);
      this.displaced.splice(i, 1);
    }
  }

  /** After cells have come or gone: their cars are others now. */
  forget(gone: readonly ParkedCar[]) {
    this.nearX = NaN;
    for (const slot of this.loose) if (slot.car && gone.includes(slot.car)) this.settle(slot);
    for (const car of gone) if (this.bays.delete(car)) this.displaced.splice(this.displaced.indexOf(car), 1);
  }

  /** Leaves every car that still moves where it is now. */
  settleAll() {
    for (const slot of this.loose) if (slot.car) this.settle(slot);
  }

  /** Puts every car back in its bay. */
  restore() {
    this.settleAll();
    for (const [car, bay] of this.bays) {
      Object.assign(car, bay);
      this.ground.settleParked(car);
    }
    this.bays.clear();
    this.displaced.length = 0;
    this.nearX = NaN;
  }

  private setLoose(car: ParkedCar) {
    let slot = this.loose[0]!;
    for (const other of this.loose) {
      if (!other.car) {
        slot = other;
        break;
      }
      if (other.still > slot.still) slot = other;
    }
    if (slot.car) this.settle(slot);
    if (!this.bays.has(car)) {
      const { x, y, z, heading, pitch, roll } = car;
      this.bays.set(car, { x, y, z, heading, pitch, roll });
      this.displaced.push(car);
    }
    slot.car = car;
    slot.still = slot.jolt = 0;
    car.loose = true;
    this.ground.settleParked(car);
    const { at, turn, velocity } = this;
    at.x = car.x;
    at.y = car.y;
    at.z = car.z;
    turn.y = Math.sin(car.heading / 2);
    turn.w = Math.cos(car.heading / 2);
    velocity.x = velocity.y = velocity.z = 0;
    slot.body.setEnabled(true);
    slot.body.setTranslation(at, true);
    slot.body.setRotation(turn, true);
    slot.body.setLinvel(velocity, true);
    slot.body.setAngvel(velocity, true);
    Object.assign(slot.before, velocity);
  }

  private settle(slot: LooseCar) {
    const { car } = slot;
    if (!car) return;
    slot.car = null;
    slot.jolt = 0;
    car.loose = false;
    // Whatever kept it off the ground, it does not hang there.
    standOn(car, this.groundHeight);
    this.ground.settleParked(car);
    slot.body.setEnabled(false);
  }
}

/** True when a car at (x, z) moving at (vx, vz), a moment ahead, touches the parked one and closes in on it. */
function willMeet(
  car: ParkedCar,
  x: number,
  z: number,
  heading: number,
  size: CarSize,
  vx: number,
  vz: number,
): boolean {
  const dx = car.x - x;
  const dz = car.z - z;
  if (dx * dx + dz * dz > 100) return false;
  const distance = Math.hypot(dx, dz) || 1;
  if ((vx * dx + vz * dz) / distance < HARD_HIT / 2) return false;
  return outlinesMeet(dx - vx * FORESIGHT, dz - vz * FORESIGHT, car.heading, heading, size);
}
