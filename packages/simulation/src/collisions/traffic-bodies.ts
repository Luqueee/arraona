import type RapierModule from "@dimforge/rapier3d-compat";
import { CAR, type TrafficCar } from "@arraona/shared";
import type { HitBody } from "./hits";
import {
  FORESIGHT,
  createCarBody,
  dragWheels,
  outlinesMeet,
  GROUPS,
  type GroundHeight,
  type Rapier,
  type Vehicle,
} from "@arraona/physics";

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

/** The part of ~/game/traffic/traffic that the bodies talk to. */
export interface TrafficControl {
  step(dt: number): void;
  /** Stop driving this car: the physics body owns its pose from now on. */
  suspend(slot: number): void;
  /** Take it back from wherever it ended up. @param knock largest change of speed of the crash, m/s. */
  release(slot: number, knock: number): void;
}
/** Closing speeds below this stay with the kinematic body, m/s. */
const HARD_HIT = 2.2;
/** A free body that lost or gained this much speed was really hit, m/s. */
const STRUCK = 0.7;
const FALSE_ALARM_TIME = 0.5;
const MIN_FREE_TIME = 2.5;
const MAX_FREE_TIME = 8;
/** Leaning on a car this long with the throttle open shoves it aside: nobody stays wedged in, seconds. */
const LEAN_TIME = 0.3;
const LEAN_THROTTLE = 0.25;
/** Its driver then lifts off the brakes, so it takes this share of the usual force. */
const SHOVED = 0.3;
/** Traffic further from the player's car than this needs no body: nothing can meet it, metres. */
const REACH = 70;
/** A pose jump longer than this is a respawn, not driving, metres. */
const JUMP = 3;

export interface TrafficSlot {
  body: RapierModule.RigidBody;
  collider: RapierModule.Collider;
  /** Velocity before the physics step. */
  before: { x: number; y: number; z: number };
  /** Change of speed in the last step and the largest since it was hit, m/s. */
  jolt: number;
  knock: number;
  mode: "off" | "driven" | "free";
  /** Passes through the player's car, which has just been placed on top of it. */
  ghost: boolean;
  freeTime: number;
  struck: boolean;
  shoved: boolean;
  /** How long the player has been leaning on it. */
  leaning: number;
  launchX: number;
  launchZ: number;
}

/** Gives every traffic car a body: kinematic while it drives itself, dynamic for a few seconds after a real crash. */
export class TrafficBodies {
  /** One per car of the traffic, in the same order. */
  readonly slots: TrafficSlot[] = [];
  private wreck: Striker | null = null;
  private freeCount = 0;
  private readonly at = { x: 0, y: 0, z: 0 };
  private readonly turn = { x: 0, y: 0, z: 0, w: 1 };
  private readonly velocity = { x: 0, y: 0, z: 0 };
  private readonly spin = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly R: Rapier,
    private readonly physics: RapierModule.World,
    private readonly cars: TrafficCar[],
    private readonly control: TrafficControl,
    private readonly groundHeight: GroundHeight,
  ) {}

  /** Runs before the physics step. Without the player's car no other needs a body. */
  update(dt: number, player: Vehicle | null) {
    this.control.step(dt);
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i]!;
      const slot = (this.slots[i] ??= this.createSlot());
      slot.jolt = 0;
      if (slot.mode === "free" && car.active) {
        this.brake(dt, slot, car);
        slot.body.linvel(slot.before);
        continue;
      }
      const reach = slot.mode === "off" ? REACH : REACH + 10;
      if (!car.active || !player || Math.abs(car.x - player.position.x) + Math.abs(car.z - player.position.z) > reach) {
        if (slot.mode !== "off") this.switchOff(slot);
        continue;
      }
      this.follow(slot, car);
      slot.before.x = -Math.sin(car.heading) * car.speed;
      slot.before.z = -Math.cos(car.heading) * car.speed;
      if (slot.ghost) this.updateGhost(slot, car, player);
      else if (this.aboutToCrash(car, player)) this.setFree(i, slot, car);
      else {
        slot.leaning = this.leansOn(car, player) ? slot.leaning + dt : 0;
        if (slot.leaning < LEAN_TIME) continue;
        this.setFree(i, slot, car);
        slot.struck = slot.shoved = true;
      }
    }
  }

  /** Hands over every car that slides about out of control. The object is the same every time. */
  eachWreck(visit: (wreck: Striker) => void) {
    if (!this.freeCount) return;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      if (slot.mode !== "free") continue;
      const wreck = (this.wreck ??= {
        body: "traffic",
        index: i,
        rigid: slot.body,
        heading: 0,
        halfWidth: CAR.width / 2,
        halfLength: CAR.length / 2,
        mass: CAR.mass,
        inertia: (CAR.mass * (CAR.width ** 2 + CAR.length ** 2)) / 12,
      });
      wreck.index = i;
      wreck.rigid = slot.body;
      wreck.heading = this.cars[i]!.heading;
      visit(wreck);
    }
  }

  /** Runs after the physics step: free bodies write their pose back. */
  afterStep(dt: number) {
    if (!this.freeCount) return;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      const car = this.cars[i]!;
      if (slot.mode !== "free") continue;
      const { at, turn, velocity: v } = this;
      slot.body.translation(at);
      slot.body.rotation(turn);
      slot.body.linvel(v);
      car.x = at.x;
      car.z = at.z;
      car.heading = 2 * Math.atan2(turn.y, turn.w);
      const fx = -Math.sin(car.heading);
      const fz = -Math.cos(car.heading);
      const half = CAR.wheelbase / 2;
      const front = this.groundHeight(at.x + fx * half, at.z + fz * half, car.y);
      const rear = this.groundHeight(at.x - fx * half, at.z - fz * half, car.y);
      car.y = Math.max((front + rear) / 2, at.y);
      car.pitch = Math.atan((front - rear) / CAR.wheelbase);
      car.speed = v.x * fx + v.z * fz;
      car.spin += (car.speed / CAR.wheelRadius) * dt;
      car.braking = true;

      slot.jolt = Math.hypot(v.x - slot.before.x, v.z - slot.before.z);
      slot.knock = Math.max(slot.knock, slot.jolt);
      slot.freeTime += dt;
      slot.struck ||= Math.hypot(v.x - slot.launchX, v.z - slot.launchZ) > STRUCK;
      const resting = Math.hypot(v.x, v.z) < 0.3;
      const done = slot.struck
        ? slot.freeTime > MAX_FREE_TIME || (resting && slot.freeTime > MIN_FREE_TIME)
        : slot.freeTime > FALSE_ALARM_TIME;
      if (done) this.handBack(i, slot);
    }
  }

  private handBack(index: number, slot: TrafficSlot) {
    this.freeCount--;
    slot.mode = "driven";
    slot.body.setBodyType(this.R.RigidBodyType.KinematicPositionBased, true);
    this.control.release(index, slot.knock);
  }

  /**
   * Lets the player's car, `length` metres long, appear on top of traffic without a blast. Wrecks within `reach` metres
   * go back to the traffic.
   */
  makeWay(x: number, z: number, length: number, reach = 0) {
    for (let i = 0; i < this.slots.length; i++) {
      const car = this.cars[i]!;
      const slot = this.slots[i]!;
      if (!car.active) continue;
      const distance = Math.hypot(car.x - x, car.z - z);
      if (slot.mode === "free" && distance < reach) this.handBack(i, slot);
      if (distance > (CAR.length + length) / 2 + 1) continue;
      slot.ghost = true;
      slot.collider.setCollisionGroups(GROUPS.trafficGhost);
    }
  }

  private createSlot(): TrafficSlot {
    const { R, physics } = this;
    return {
      ...createCarBody(R, physics, R.RigidBodyType.KinematicPositionBased),
      before: { x: 0, y: 0, z: 0 },
      jolt: 0,
      knock: 0,
      mode: "off",
      ghost: false,
      freeTime: 0,
      struck: false,
      shoved: false,
      leaning: 0,
      launchX: 0,
      launchZ: 0,
    };
  }

  private switchOff(slot: TrafficSlot) {
    if (slot.mode === "free") {
      this.freeCount--;
      slot.body.setBodyType(this.R.RigidBodyType.KinematicPositionBased, false);
    }
    slot.mode = "off";
    slot.ghost = false;
    slot.collider.setCollisionGroups(GROUPS.traffic);
    slot.body.setEnabled(false);
  }

  private follow(slot: TrafficSlot, car: TrafficCar) {
    const { at, turn } = this;
    slot.body.translation(at);
    const jumped = slot.mode === "off" || Math.hypot(car.x - at.x, car.z - at.z) > JUMP;
    at.x = car.x;
    at.y = car.y;
    at.z = car.z;
    turn.y = Math.sin(car.heading / 2);
    turn.w = Math.cos(car.heading / 2);
    if (jumped) {
      slot.body.setEnabled(true);
      slot.body.setTranslation(at, true);
      slot.body.setRotation(turn, true);
      slot.mode = "driven";
    }
    slot.body.setNextKinematicTranslation(at);
    slot.body.setNextKinematicRotation(turn);
  }

  private updateGhost(slot: TrafficSlot, car: TrafficCar, player: Vehicle) {
    const apart = (CAR.length + player.size.length) / 2 + 0.6;
    if (Math.hypot(car.x - player.position.x, car.z - player.position.z) < apart) return;
    slot.ghost = false;
    slot.collider.setCollisionGroups(GROUPS.traffic);
  }

  /** True when both outlines, moved a moment ahead, overlap and the cars are closing in fast. */
  private aboutToCrash(car: TrafficCar, player: Vehicle): boolean {
    const { position: p, velocity: v } = player;
    let dx = car.x - p.x;
    let dz = car.z - p.z;
    if (dx * dx + dz * dz > 100 || Math.abs(car.y - p.y) > 2) return false;
    const fx = -Math.sin(car.heading);
    const fz = -Math.cos(car.heading);
    const rvx = v.x - fx * car.speed;
    const rvz = v.z - fz * car.speed;
    const distance = Math.hypot(dx, dz) || 1;
    if (Math.hypot(rvx, rvz) < HARD_HIT || (rvx * dx + rvz * dz) / distance < 0.5) return false;
    dx -= rvx * FORESIGHT;
    dz -= rvz * FORESIGHT;
    return outlinesMeet(dx, dz, car.heading, player.heading, player.size);
  }

  private leansOn(car: TrafficCar, player: Vehicle): boolean {
    const { position: p, forward, throttle, drivetrain, speed } = player;
    if (throttle < LEAN_THROTTLE || Math.abs(speed) > HARD_HIT) return false;
    const dx = car.x - p.x;
    const dz = car.z - p.z;
    if (dx * dx + dz * dz > 25 || Math.abs(car.y - p.y) > 2 || (dx * forward.x + dz * forward.z) * drivetrain.gear < 0)
      return false;
    return outlinesMeet(dx, dz, car.heading, player.heading, player.size);
  }

  private setFree(index: number, slot: TrafficSlot, car: TrafficCar) {
    this.control.suspend(index);
    this.freeCount++;
    slot.mode = "free";
    slot.freeTime = slot.knock = 0;
    slot.struck = slot.shoved = false;
    slot.leaning = 0;
    slot.launchX = -Math.sin(car.heading) * car.speed;
    slot.launchZ = -Math.cos(car.heading) * car.speed;
    slot.body.setBodyType(this.R.RigidBodyType.Dynamic, true);
    this.velocity.x = slot.launchX;
    this.velocity.y = 0;
    this.velocity.z = slot.launchZ;
    slot.body.setLinvel(this.velocity, true);
    this.spin.x = this.spin.y = this.spin.z = 0;
    slot.body.setAngvel(this.spin, true);
  }

  /** Tyre drag of a car whose driver is standing on the brakes. An untouched one just keeps rolling. */
  private brake(dt: number, slot: TrafficSlot, car: TrafficCar) {
    if (!slot.struck) return;
    const { body } = slot;
    const v = this.velocity;
    body.linvel(v);
    dragWheels(v, car.heading, slot.shoved ? SHOVED : 1, dt);
    body.setLinvel(v, true);
  }
}
