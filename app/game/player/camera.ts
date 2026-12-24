import type RapierModule from "@dimforge/rapier3d-compat";
import { Euler, Quaternion, Vector3 } from "three";
import type { PerspectiveCamera } from "three";
import type { CarSize, Runtime } from "../contracts";
import { GROUPS } from "./physics/colliders";
import type { Rapier } from "./physics/colliders";
import type { Vehicle } from "./vehicle";

/** Where the lenses fixed to a car sit, in the car's frame. */
export interface Lenses {
  /** Between the driver's eyes. */
  eye: readonly [number, number, number];
  /** Neutral pitch in radians, matched to the windscreen and dashboard. */
  cockpitPitch?: number;
  /** Just ahead of the windscreen. */
  bonnet: readonly [number, number, number];
}

type View = "near" | "far" | "bonnet" | "cockpit";
const NEXT_VIEW: Record<View, View> = { near: "far", far: "bonnet", bonnet: "cockpit", cockpit: "near" };

interface Framing {
  distance: number;
  pivotHeight: number;
  /** Shift of the pivot to the right of the subject. */
  shoulder: number;
  pitch: number;
}

const ON_FOOT: Framing = { distance: 3.2, pivotHeight: 1.58, shoulder: 0.42, pitch: -0.12 };
const CHASE: Record<"near" | "far", Framing> = {
  near: { distance: 5.9, pivotHeight: 1.5, shoulder: 0, pitch: -0.16 },
  far: { distance: 9, pivotHeight: 1.7, shoulder: 0, pitch: -0.2 },
};
/** A camera fixed to the car, in the car's frame. */
interface Mount {
  eye: Vector3;
  pitch: number;
  near: number;
  /** How far the player may turn it to either side, and look down facing ahead and facing fully sideways. */
  turn: number;
  down: readonly [ahead: number, aside: number];
}
const NEAR = 0.2;
/** Without this much room behind it the chase view climbs, or turns around the car, for a better place. */
const ROOM = 4.2;
const LIFTS = [0, 0.3, 0.65, 1, 1.4] as const;
const SWINGS = [0, 0.35, -0.35, 0.75, -0.75, 1.3, -1.3, 2.1, -2.1, Math.PI] as const;
/** Every place to try, from the least to the most disturbing. */
const PLACES = LIFTS.flatMap((lift) =>
  SWINGS.map((swing) => ({ lift, swing, effort: lift + 1.1 * Math.abs(swing) })),
).sort((a, b) => a.effort - b.effort);
/** Staying with the place already chosen is worth this much effort. */
const LOYALTY = 0.15;
/** Frames between two searches while the view is cramped or on its way back. */
const SEARCH_INTERVAL = 6;
/** Effort that a metre of missing room is worth. */
const CRAMPED = 0.45;
/** What the probe needs beyond the reach of a ray. */
const RAY_MARGIN = 0.45;
/** The lens keeps this far from a box around the player's own car. */
const BODY_GAP = 0.47;
/** Looking up tilts the lens; the camera itself stays above the road. */
const LOW_ARM = 0.1;
/** The probe stops this short of what it meets, so the next cast does not start in contact. */
const SKIN = 0.05;

const FOV_SLOW = 55;
const FOV_FAST = 68;
const FAST = 36;
/** Extra width of the view in a full slide, degrees. */
const FOV_SLIDE = 5;
const RECENTRE_AFTER = 1.5;
const TOO_CLOSE = 0.65;
const PITCH_MIN = -1.25;
const PITCH_MAX = 0.65;

/** Shake at full effect, radians. Trauma builds up with knocks and counts squared. */
const SPEED_SHAKE = 0.0016;
const RUMBLE_SHAKE = 0.0026;
const TRAUMA_SHAKE = 0.045;

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const smoothstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** Smooth noise in [-1, 1] from sines that never line up. */
const wobble = (t: number) => (Math.sin(t * 2.1) + Math.sin(t * 3.7 + 1.3) + Math.sin(t * 6.3 + 0.7)) / 3;

export class CameraRig {
  yaw = 0;
  private pitch = ON_FOOT.pitch;
  private view: View = "near";
  private zoom = 1;
  private distance = ON_FOOT.distance;
  private sinceLook = Infinity;
  private lookYaw = 0;
  private lookPitch = 0;
  private fov = FOV_SLOW;
  private mode: Runtime["mode"] = "car";
  private lookingBack = false;
  private trauma = 0;
  private time = 0;
  private beat = 0;
  private anchorY = 0;
  private started = false;
  private readonly anchor = new Vector3();
  private readonly pivot = new Vector3();
  private readonly lastPivot = new Vector3();
  /** Remainder of the previous pivot after switching between car and person; it melts away. */
  private readonly carry = new Vector3();
  private readonly arm = new Vector3();
  private readonly direction = new Vector3();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly carRotation = new Quaternion();
  private readonly lookRotation = new Quaternion();
  private readonly upright = { x: 0, y: 0, z: 0, w: 1 };
  // The probe has to enclose the corners of the near plane at the widest field of view in use.
  private readonly footProbe: RapierModule.Ball;
  private readonly carProbe: RapierModule.Ball;
  private readonly bonnet: Mount = { eye: new Vector3(), pitch: -0.04, near: NEAR, turn: 1.2, down: [0.3, 0.2] };
  // Seat, door and pillar come closer to the eyes than anything outside.
  // Turned further, or down while turned, she would be looking at her own seat and shoulder.
  private readonly cockpit: Mount = { eye: new Vector3(), pitch: -0.087, near: 0.1, turn: 2, down: [0.5, 0.1] };
  private size!: CarSize;
  /** How far the chase view has climbed and turned from what was asked for, and where it is heading. */
  private lift = 0;
  private swing = 0;
  private liftGoal = 0;
  private swingGoal = 0;
  private untilSearch = 0;
  /** Room along the last arm tried, and the length at which that arm has left the car behind. */
  private free = 0;
  private clear = 0;
  private readonly ray: RapierModule.Ray;
  private readonly inverse = new Quaternion();
  private readonly local = new Vector3();
  private readonly localArm = new Vector3();

  constructor(
    R: Rapier,
    private readonly physics: RapierModule.World,
    size: CarSize,
    lenses: Lenses,
  ) {
    this.setCar(size, lenses);
    this.footProbe = new R.Ball(0.29);
    this.carProbe = new R.Ball(0.36);
    this.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  }

  /** The player changed cars. */
  setCar(size: CarSize, { eye, bonnet, cockpitPitch = -0.087 }: Lenses) {
    this.size = size;
    this.bonnet.eye.fromArray(bonnet);
    this.cockpit.eye.fromArray(eye);
    this.cockpit.pitch = cockpitPitch;
  }

  /** Jumps behind the subject without easing, after a teleport or a reset. */
  snap(heading: number) {
    this.yaw = heading;
    this.pitch = this.mode === "car" ? CHASE.near.pitch : ON_FOOT.pitch;
    this.lookingBack = false;
    this.lookYaw = this.lookPitch = 0;
    this.sinceLook = Infinity;
    this.started = false;
    this.carry.set(0, 0, 0);
  }

  /** The camera rides in the driver's seat or on the bonnet. */
  get inside() {
    return this.mode === "car" && !this.lookingBack && (this.view === "bonnet" || this.view === "cockpit");
  }

  cycleView() {
    if (this.mode !== "car") return;
    this.view = NEXT_VIEW[this.view];
    this.lookYaw = this.lookPitch = 0;
  }

  /** Velocity lost in a knock, m/s. */
  jolt(impact: number) {
    if (impact > 0.6) this.trauma = Math.min(1, this.trauma + impact / 11);
  }

  /** Looks behind the car for as long as it is held. */
  lookBack(held: boolean, vehicle: Vehicle) {
    const active = held && this.mode === "car";
    if (active) {
      this.yaw = wrap(vehicle.heading + Math.PI);
      this.pitch = CHASE.near.pitch;
      this.sinceLook = 0;
    } else if (this.lookingBack) {
      this.yaw = vehicle.heading;
      this.sinceLook = Infinity;
    }
    if (active !== this.lookingBack) this.started = false;
    this.lookingBack = active;
  }

  /** Radians to turn: positive x looks left, positive y looks up. */
  look(x: number, y: number) {
    if (x === 0 && y === 0) return;
    this.sinceLook = 0;
    if (this.lookingBack) return;
    if (this.mode === "car" && (this.view === "bonnet" || this.view === "cockpit")) {
      const { turn, down } = this.view === "bonnet" ? this.bonnet : this.cockpit;
      this.lookYaw = Math.max(-turn, Math.min(turn, this.lookYaw + x));
      const lowest = down[0] + (down[1] - down[0]) * smoothstep(Math.abs(this.lookYaw) / 1.2);
      this.lookPitch = Math.max(-lowest, Math.min(0.5, this.lookPitch + y));
      return;
    }
    this.yaw = wrap(this.yaw + x);
    this.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.pitch + y));
  }

  zoomBy(factor: number) {
    this.zoom = Math.max(0.6, Math.min(1.8, this.zoom * factor));
  }

  update(dt: number, camera: PerspectiveCamera, runtime: Runtime, vehicle: Vehicle) {
    this.sinceLook += dt;
    const switched = runtime.mode !== this.mode;
    this.mode = runtime.mode;
    const driving = this.mode === "car";
    const speed = driving ? Math.hypot(vehicle.velocity.x, vehicle.velocity.z) : 0;
    const sliding = driving ? smoothstep((Math.abs(vehicle.slide) - 0.12) / 0.35) : 0;
    const target = driving
      ? FOV_SLOW + (FOV_FAST - FOV_SLOW) * smoothstep(speed / FAST) + FOV_SLIDE * sliding
      : FOV_SLOW;
    this.fov += (target - this.fov) * ease(3, dt);

    const { view } = this;
    const outside = !driving || this.lookingBack || view === "near" || view === "far";
    const mount = outside ? null : view === "bonnet" ? this.bonnet : this.cockpit;
    if (mount) this.ride(dt, camera, runtime, mount);
    else this.chase(dt, camera, runtime, vehicle, speed, sliding, switched);
    this.shake(dt, camera, vehicle, driving, mount !== null);

    runtime.viewHeading = mount || !driving ? this.yaw : wrap(this.yaw + this.swing);
    const near = mount?.near ?? NEAR;
    if (Math.abs(camera.fov - this.fov) > 0.02 || camera.near !== near) {
      camera.fov = this.fov;
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  /** Turns the finished view by a hair: engine and road at speed, the texture of the surface, and knocks. */
  private shake(dt: number, camera: PerspectiveCamera, vehicle: Vehicle, driving: boolean, mounted: boolean) {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    // Above some 12 Hz a frame rate of 60 would alias, so fast surfaces shake at their limit.
    this.beat += Math.min(12, vehicle.rumbleRate) * 2 * Math.PI * dt;
    const pace = driving ? Math.min(1, Math.abs(vehicle.speed) / 44) : 0;
    // A camera bolted to the car already moves with it.
    const share = mounted ? 0.6 : 1;
    const speed = SPEED_SHAKE * pace * pace * share;
    const rumble = driving ? RUMBLE_SHAKE * vehicle.rumble * share : 0;
    const knock = TRAUMA_SHAKE * this.trauma * this.trauma;
    if (speed + rumble + knock < 1e-5) return;
    const { time: t, beat } = this;
    const x = speed * wobble(t * 7.3) + rumble * Math.sin(beat) + knock * wobble(t * 11 + 40);
    const y = speed * wobble(t * 6.1 + 9) + rumble * 0.4 * Math.sin(beat * 0.73 + 1) + knock * wobble(t * 10 + 80);
    const z =
      speed * 0.7 * wobble(t * 5.2 + 21) + rumble * 0.6 * Math.sin(beat * 0.61 + 2) + knock * 0.8 * wobble(t * 9 + 5);
    camera.quaternion.multiply(this.lookRotation.setFromEuler(this.euler.set(x, y, z)));
  }

  private ride(dt: number, camera: PerspectiveCamera, { car }: Runtime, mount: Mount) {
    if (this.sinceLook > RECENTRE_AFTER) {
      const recenter = ease(4, dt);
      this.lookYaw -= this.lookYaw * recenter;
      this.lookPitch -= this.lookPitch * recenter;
    }
    this.carRotation.fromArray(car.quaternion);
    camera.position.copy(mount.eye).applyQuaternion(this.carRotation);
    camera.position.x += car.position[0];
    camera.position.y += car.position[1];
    camera.position.z += car.position[2];
    this.lookRotation.setFromEuler(this.euler.set(this.lookPitch + mount.pitch, this.lookYaw, 0));
    camera.quaternion.copy(this.carRotation).multiply(this.lookRotation);
    camera.getWorldDirection(this.direction);
    this.yaw = Math.atan2(-this.direction.x, -this.direction.z);
    this.started = false;
  }

  private chase(
    dt: number,
    camera: PerspectiveCamera,
    runtime: Runtime,
    vehicle: Vehicle,
    speed: number,
    sliding: number,
    switched: boolean,
  ) {
    const driving = runtime.mode === "car";
    const framing = driving ? CHASE[this.view === "far" ? "far" : "near"] : ON_FOOT;
    const subject = driving ? runtime.car.position : runtime.person.position;
    const { velocity } = vehicle;

    if (driving && !this.lookingBack && this.sinceLook > RECENTRE_AFTER) {
      // Aim between where the car points and where it is going, so slides and bends open up on screen.
      let behind = vehicle.heading;
      if (vehicle.speed > 3) behind += wrap(Math.atan2(-velocity.x, -velocity.z) - behind) * (0.55 + 0.27 * sliding);
      const settle = Math.min(1, (this.sinceLook - RECENTRE_AFTER) / 0.6);
      this.yaw = wrap(this.yaw + wrap(behind - this.yaw) * ease(settle * Math.min(6, 2.4 + speed * 0.14), dt));
      const slope = Math.asin(Math.max(-1, Math.min(1, vehicle.forward.y)));
      this.pitch += (framing.pitch + slope * 0.7 - this.pitch) * ease(settle * 2.5, dt);
    }

    // The anchor is always in free space; suspension travel and kerbs are filtered out of its height.
    const height = subject[1] + framing.pivotHeight;
    if (!this.started || switched || Math.abs(height - this.anchorY) > 1.5) this.anchorY = height;
    else this.anchorY += (height - this.anchorY) * ease(driving ? 9 : 22, dt);
    this.anchor.set(subject[0], this.anchorY, subject[2]);

    const ahead = driving ? Math.min(1.3, speed * 0.045) / Math.max(speed, 1) : 0;
    this.arm.set(
      Math.cos(this.yaw) * framing.shoulder + velocity.x * ahead,
      0,
      -Math.sin(this.yaw) * framing.shoulder + velocity.z * ahead,
    );
    this.pivot.copy(this.anchor).add(this.arm);
    if (switched && this.started) this.carry.copy(this.lastPivot).sub(this.pivot);
    else this.carry.multiplyScalar(1 - ease(7, dt));
    this.pivot.add(this.carry);

    const probe = driving ? this.carProbe : this.footProbe;
    this.arm.copy(this.pivot).sub(this.anchor);
    const lead = this.arm.length();
    const reach = lead * this.freeFraction(this.anchor, this.arm, probe) - SKIN;
    this.pivot.copy(this.anchor).addScaledVector(this.arm, lead > SKIN ? Math.max(0, reach) / lead : 0);
    this.lastPivot.copy(this.pivot);

    const wanted = framing.distance * this.zoom + (driving ? 1.5 * smoothstep(speed / FAST) : 0);
    if (driving) {
      this.orbit(dt, camera, runtime, wanted);
      return;
    }
    this.lift = this.swing = this.liftGoal = this.swingGoal = 0;
    camera.quaternion.setFromEuler(this.euler.set(this.pitch, this.yaw, 0));
    this.arm.set(0, 0, 1).applyQuaternion(camera.quaternion).multiplyScalar(wanted);
    this.free = wanted * this.freeFraction(this.pivot, this.arm, probe);
    this.settle(dt, wanted, 0);
    camera.position.copy(this.pivot).addScaledVector(this.arm, this.distance / wanted);
    // Backed against a wall the lens ends up inside the figure; better to see past it.
    if (camera.position.distanceToSquared(this.anchor) < TOO_CLOSE * TOO_CLOSE) runtime.person.visible = false;
    this.started = true;
  }

  /** In at once, out gently, and never nearer than `least`. */
  private settle(dt: number, wanted: number, least: number) {
    const { free } = this;
    const from = this.started ? this.distance : wanted;
    this.distance = Math.max(least, Math.min(free, from + (wanted - from) * ease(3.5, dt)));
  }

  /** Places the lens around the player's car: where the player looks from if it fits, or the nearest place that does. */
  private orbit(dt: number, camera: PerspectiveCamera, { car }: Runtime, wanted: number) {
    this.inverse.fromArray(car.quaternion).invert();
    this.local.copy(this.pivot);
    this.local.x -= car.position[0];
    this.local.y -= car.position[1];
    this.local.z -= car.position[2];
    this.local.applyQuaternion(this.inverse);

    const room = Math.min(ROOM, wanted - 0.1);
    this.probeArm(this.lift, this.swing, wanted);
    this.untilSearch--;
    const strayed = this.lift > 0.01 || Math.abs(this.swing) > 0.01;
    if (!this.started || this.free < this.clear || (this.untilSearch <= 0 && (strayed || this.free < room))) {
      this.search(wanted, room);
      this.untilSearch = SEARCH_INTERVAL;
    }
    const { lift, swing } = this;
    const rate = this.started ? 1 : Infinity;
    this.lift += (this.liftGoal - lift) * ease((this.liftGoal > lift ? 5 : 1.8) * rate, dt);
    this.swing +=
      wrap(this.swingGoal - swing) * ease((Math.abs(this.swingGoal) > Math.abs(swing) ? 4.5 : 1.8) * rate, dt);
    this.probeArm(this.lift, this.swing, wanted);
    // On its way to the goal the arm must not cross anything either, so it skips what does not fit.
    for (let i = 1; i <= 4 && this.free < this.clear; i++) {
      this.lift = lift + ((this.liftGoal - lift) * i) / 4;
      this.swing = wrap(swing + (wrap(this.swingGoal - swing) * i) / 4);
      this.probeArm(this.lift, this.swing, wanted);
    }

    if (this.free < this.clear) {
      // Nowhere to go but up: right over the roof, looking down.
      this.arm.set(0, 1, 0).applyQuaternion(this.carRotation.fromArray(car.quaternion));
      camera.position.copy(this.pivot).addScaledVector(this.arm, this.size.height + BODY_GAP - this.local.y);
      camera.quaternion.setFromEuler(this.euler.set(PITCH_MIN, this.yaw, 0));
      this.distance = this.clear;
      this.started = true;
      return;
    }
    this.settle(dt, wanted, this.clear);
    camera.position.copy(this.pivot).addScaledVector(this.arm, this.distance);
    const upward = Math.max(0, this.pitch - LOW_ARM) * Math.max(0, 1 - this.lift / 0.4);
    camera.quaternion.setFromEuler(this.euler.set(this.armPitch(this.lift) + upward, this.yaw + this.swing, 0));
    this.started = true;
  }

  private armPitch(lift: number): number {
    return Math.max(PITCH_MIN, Math.min(LOW_ARM, this.pitch) - lift);
  }

  /** Points `arm`, one metre long, and works out from which length on it is clear of the player's own car. */
  private aimArm(lift: number, swing: number) {
    const pitch = this.armPitch(lift);
    const yaw = this.yaw + swing;
    const cosPitch = Math.cos(pitch);
    this.arm.set(Math.sin(yaw) * cosPitch, -Math.sin(pitch), Math.cos(yaw) * cosPitch);
    const { local: o } = this;
    const d = this.localArm.copy(this.arm).applyQuaternion(this.inverse);
    // Slabs of the box, open towards the road.
    const { width, length, height } = this.size;
    const x = width / 2 + BODY_GAP;
    const z = length / 2 + BODY_GAP;
    const top = height + BODY_GAP;
    let enter = 0;
    let leave = Infinity;
    if (Math.abs(d.x) > 1e-6) {
      enter = Math.max(enter, (-Math.sign(d.x) * x - o.x) / d.x);
      leave = Math.min(leave, (Math.sign(d.x) * x - o.x) / d.x);
    } else if (Math.abs(o.x) > x) leave = -1;
    if (Math.abs(d.z) > 1e-6) {
      enter = Math.max(enter, (-Math.sign(d.z) * z - o.z) / d.z);
      leave = Math.min(leave, (Math.sign(d.z) * z - o.z) / d.z);
    } else if (Math.abs(o.z) > z) leave = -1;
    if (d.y > 1e-6) leave = Math.min(leave, (top - o.y) / d.y);
    else if (d.y < -1e-6) enter = Math.max(enter, (top - o.y) / d.y);
    else if (o.y > top) leave = -1;
    this.clear = leave > enter ? leave : 0;
  }

  /** Measures one arm with the whole probe. */
  private probeArm(lift: number, swing: number, wanted: number) {
    this.aimArm(lift, swing);
    this.probeAimedArm(wanted);
  }

  private probeAimedArm(wanted: number) {
    const length = Math.max(wanted, this.clear + SKIN);
    this.free = length * this.freeFraction(this.pivot, this.arm.multiplyScalar(length), this.carProbe);
    this.arm.divideScalar(length);
  }

  /** Looks for the lift and swing that change the view the least and still leave it room. */
  private search(wanted: number, room: number) {
    const { ray, pivot, arm } = this;
    ray.origin.x = pivot.x;
    ray.origin.y = pivot.y;
    ray.origin.z = pivot.z;
    const { liftGoal, swingGoal } = this;
    let found = Infinity;
    for (const { lift, swing, effort } of PLACES) {
      if (effort - LOYALTY >= found) break;
      // Changing sides costs extra, and so does leaving a goal that still works.
      let cost = effort;
      if (this.started && swing * this.swing < 0) cost += 0.35;
      if (this.started && lift === liftGoal && swing === swingGoal) cost -= LOYALTY;
      if (cost >= found) continue;
      this.aimArm(lift, swing);
      const length = Math.max(wanted, this.clear + SKIN);
      ray.dir.x = arm.x;
      ray.dir.y = arm.y;
      ray.dir.z = arm.z;
      const hit = this.physics.castRay(ray, length + RAY_MARGIN, true, undefined, GROUPS.camera);
      // A ray is cheaper than the probe and rules most places out.
      const free = hit ? hit.timeOfImpact - RAY_MARGIN : length;
      if (free < this.clear || cost + CRAMPED * Math.max(0, room - free) >= found) continue;
      this.probeAimedArm(wanted);
      if (this.free < this.clear) continue;
      cost += CRAMPED * Math.max(0, room - this.free);
      if (cost >= found) continue;
      found = cost;
      this.liftGoal = lift;
      this.swingGoal = swing;
    }
  }

  /** How much of `motion` the probe can travel before it touches ground, a building or a parked car. */
  private freeFraction(from: Vector3, motion: Vector3, probe: RapierModule.Ball): number {
    if (motion.lengthSq() < 1e-6) return 1;
    // Already in contact, it may still move away.
    const hit = this.physics.castShape(from, this.upright, motion, probe, 0, 1, false, undefined, GROUPS.camera);
    return hit ? hit.time_of_impact : 1;
  }
}
