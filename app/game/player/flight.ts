import type RapierModule from "@dimforge/rapier3d-compat";
import { CubicBezierCurve3, Euler, MathUtils, Quaternion, Vector3 } from "three";
import type { PerspectiveCamera } from "three";
import { create } from "zustand";
import type { DroneState, Placed } from "../contracts";
import { GROUPS } from "./physics/colliders";
import type { GroundHeight, Rapier } from "./physics/colliders";
import { LEAD } from "./physics/staticWorld";
import type { StaticWorld } from "./physics/staticWorld";

/** Where the car would be set down, and the name of the street. */
export interface LandingSpot extends Placed {
  street: string;
}

interface FlightState {
  on: boolean;
  /** Nobody is in the car: she waits below on foot. */
  onFoot: boolean;
  /** Index into GEARS. */
  gear: number;
  /** The two ways to come down are on offer. */
  offering: boolean;
  /** For the car, kept up to date by the interface while on offer. null when there is no street near. */
  spot: LandingSpot | null;
  /** On its way down by itself. */
  returning: boolean;
  /** The player has hidden the interface. */
  bare: boolean;
  /** Why something was not possible, shown for a moment. */
  notice: string | null;
}

const GROUNDED: FlightState = {
  on: false,
  onFoot: false,
  gear: 1,
  offering: false,
  spot: null,
  returning: false,
  bare: false,
  notice: null,
};

/** What the interface needs to know about a flight. The rest is in `runtime.drone`. */
export const useFlight = create<FlightState>()(() => GROUNDED);

/** Top speeds ahead and up, m/s. */
export const GEARS = [
  { name: "Lenta", pace: 7, climb: 4 },
  { name: "Media", pace: 24, climb: 10 },
  { name: "Rápida", pace: 60, climb: 18 },
] as const;
/** How eagerly the drone follows the hands, 1/s, and the most it can do, m/s2. */
const RESPONSE = 2.4;
const THRUST = 26;

const RADIUS = 0.4;
/** Gap kept from whatever it touches. */
const SKIN = 0.02;
/** Changes of direction along walls and corners within a frame. */
const SLIDES = 4;
const LOWEST = 0.5;
const HIGHEST = 350;
/** The invisible wall at the end of the map goes up to 400. */
const WALL_TOP = 392;
/** No building of the city reaches this high over the ground, so up here nothing has to be solid. */
const OPEN = 130;
/** Colliders are asked for from here down: they have to be there by the time the drone is at OPEN. */
const SOLID_FROM = OPEN + 60;
/** The drone slows down at this rate, m/s2, to stop this far from the end of the map or from ground still loading. */
const BRAKING = 24;
const MARGIN = 8;
const STRIDE = 8;
/** The ground this far ahead already counts, seconds. */
const FORESIGHT = 0.3;

/** It rises by itself at first, to above the trees of a street, seconds and m/s. */
const LIFT_TIME = 2.8;
const LIFT_SPEED = 4.4;

const PITCH_MIN = -1.55;
const PITCH_MAX = 1.1;
const LOOK_RATE = 16;
/** Radians per m/s2 sideways and ahead, and the most of each. */
const LEAN = 0.011;
const MAX_LEAN = 0.2;
const DIP = 0.0028;
const MAX_DIP = 0.055;
const FOV = 62;
const FOV_FAST = 72;
/** With nothing near, a farther near plane keeps road markings from flickering. */
const NEAR = 0.2;
const NEAR_HIGH = 2;

/** Travel of the wheel that changes gear, as the logarithm of the zoom, and the pause until the next change. */
const WHEEL_NOTCH = 0.08;
const WHEEL_PAUSE = 0.25;

/** The way back is straight or goes this far over its higher end, and then down onto the player, metres. */
const DETOURS = [0, 1, 12, 25, 45, 80] as const;
/** On a longer way the middle has no colliders to ask, so it stays this high until it is there. */
const BLIND = 170;
const OVER_ROOFS = 80;
const PATH_STEPS = 20;

const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 } as const;
const { clamp, lerp, smootherstep, smoothstep } = MathUtils;
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export interface FlightControls {
  /** Relative to the view, length up to 1. */
  moveX: number;
  moveY: number;
  /** -1 down to 1 up. */
  rise: number;
  /** Radians since the last frame. */
  lookX: number;
  lookY: number;
}

/** Where the ground has to be solid. */
export interface Focus {
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Low enough to run into something. */
  low: boolean;
}

/** The camera drone. The body of the player waits below meanwhile. */
export class Flight {
  on = false;
  yaw = 0;
  readonly focus: Focus = { x: 0, z: 0, vx: 0, vz: 0, low: true };
  /** How hard the rotors work, 0-1. */
  effort = 0;
  /** Speed lost against something in the last frame, m/s. */
  knock = 0;
  private pitch = 0;
  private yawGoal = 0;
  private pitchGoal = 0;
  private roll = 0;
  private dip = 0;
  private fov = FOV;
  private near = NEAR;
  private lift = 0;
  private wheel = 0;
  private wheelRest = 0;
  private readonly position = new Vector3();
  private readonly velocity = new Vector3();
  private readonly change = new Vector3();
  private readonly motion = new Vector3();
  private readonly normal = new Vector3();
  private readonly before = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  /** The way back to the player's body, and how much of it is done, 0-1. */
  private readonly path = new CubicBezierCurve3();
  private readonly home = { x: 0, z: 0 };
  private detour = 0;
  private done = 0;
  /** The same, with a soft start and end. */
  share = 0;
  private duration = 1;
  private readonly ball: RapierModule.Ball;
  private readonly probe: RapierModule.Ball;

  constructor(
    R: Rapier,
    private readonly physics: RapierModule.World,
    private readonly ground: StaticWorld,
    private readonly groundHeight: GroundHeight,
    private readonly state: DroneState,
  ) {
    this.ball = new R.Ball(RADIUS);
    this.probe = new R.Ball(0.25);
  }

  /** Leaves from where the camera is. */
  start(camera: PerspectiveCamera, onFoot: boolean) {
    this.on = true;
    this.position.copy(camera.position);
    this.velocity.set(0, 0, 0);
    this.euler.setFromQuaternion(camera.quaternion);
    this.yaw = this.yawGoal = this.euler.y;
    this.pitch = this.pitchGoal = this.euler.x;
    this.roll = this.euler.z;
    this.dip = this.effort = this.knock = this.wheel = 0;
    this.fov = camera.fov;
    this.near = camera.near;
    this.lift = LIFT_TIME;
    this.publish(this.position);
    useFlight.setState({ ...GROUNDED, on: true, onFoot });
  }

  stop() {
    this.on = false;
    useFlight.setState(GROUNDED);
  }

  shift(step: number) {
    const { gear } = useFlight.getState();
    const next = clamp(gear + step, 0, GEARS.length - 1);
    if (next !== gear) useFlight.setState({ gear: next });
  }

  /** The wheel of the mouse as a zoom factor: forwards is faster. */
  turnWheel(dt: number, zoom: number) {
    this.wheelRest -= dt;
    if (this.wheelRest > 0) return;
    this.wheel = zoom === 1 ? this.wheel * Math.exp(-3 * dt) : this.wheel - Math.log(zoom);
    if (Math.abs(this.wheel) < WHEEL_NOTCH) return;
    this.shift(Math.sign(this.wheel));
    this.wheel = 0;
    this.wheelRest = WHEEL_PAUSE;
  }

  move(dt: number, { moveX, moveY, rise, lookX, lookY }: FlightControls) {
    const { position, velocity, change } = this;
    this.yawGoal += lookX;
    this.pitchGoal = clamp(this.pitchGoal + lookY, PITCH_MIN, PITCH_MAX);
    this.yaw += (this.yawGoal - this.yaw) * ease(LOOK_RATE, dt);
    this.pitch += (this.pitchGoal - this.pitch) * ease(LOOK_RATE, dt);

    const { pace, climb } = GEARS[useFlight.getState().gear]!;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const scale = pace / Math.max(1, Math.hypot(moveX, moveY));
    change.set((cos * moveX - sin * moveY) * scale, rise * climb, (-sin * moveX - cos * moveY) * scale);
    if (this.lift > 0) {
      this.lift -= dt;
      change.y = Math.max(change.y, LIFT_SPEED);
    }
    change
      .sub(velocity)
      .multiplyScalar(ease(RESPONSE, dt))
      .clampLength(0, THRUST * dt);
    velocity.add(change);

    change.divideScalar(Math.max(dt, 1e-3));
    const lean = clamp(-(change.x * cos - change.z * sin) * LEAN, -MAX_LEAN, MAX_LEAN);
    const dip = clamp((change.x * sin + change.z * cos) * DIP, -MAX_DIP, MAX_DIP);
    this.roll += (lean - this.roll) * ease(3.5, dt);
    this.dip += (dip - this.dip) * ease(3.5, dt);
    const work = clamp(0.35 + change.length() / 50 + velocity.length() / 110 + velocity.y / 45, 0.2, 1);
    this.effort += (work - this.effort) * ease(5, dt);

    this.keepInside();
    this.keepHeight();
    this.slide(dt);
    if (!useFlight.getState().returning) this.publish(position);
  }

  /** Points the camera. */
  view(dt: number, camera: PerspectiveCamera) {
    camera.position.copy(this.position);
    camera.quaternion.copy(this.look());
    const fast = smoothstep(Math.hypot(this.velocity.x, this.velocity.z), 8, 60);
    this.fov += (FOV + (FOV_FAST - FOV) * fast - this.fov) * ease(1.8, dt);
    this.near = NEAR + (NEAR_HIGH - NEAR) * smoothstep(this.state.height, 80, OPEN);
    aim(camera, this.fov, this.near);
  }

  /**
   * Starts the flight back to a camera beside the player's body, `home`. False when buildings leave no way that can be
   * seen.
   */
  head(to: Vector3, home: { x: number; z: number }): boolean {
    this.home.x = home.x;
    this.home.z = home.z;
    this.path.v3.copy(to);
    const distance = this.position.distanceTo(to);
    const blind = Math.hypot(to.x - this.position.x, to.z - this.position.z) > BLIND;
    const detours = blind ? [Math.max(1, OVER_ROOFS - this.state.height)] : DETOURS;
    const detour = detours.find((height) => this.isFree(height));
    if (detour === undefined) return false;
    this.detour = detour;
    this.done = this.share = 0;
    this.duration = clamp(1.5 + (distance + detour) / 125, 1.6, 5);
    this.lift = 0;
    useFlight.setState({ returning: true, offering: false });
    return true;
  }

  /**
   * One frame of the way back. `camera` comes in as it will be once there and goes out as it is now. True when it has
   * arrived. `move` goes on meanwhile, so that the drone loses its own speed little by little.
   */
  comeBack(dt: number, camera: PerspectiveCamera): boolean {
    this.done = Math.min(1, this.done + dt / this.duration);
    const share = (this.share = smootherstep(this.done, 0, 1));
    this.path.v3.copy(camera.position);
    this.bend(this.detour);
    this.path.getPoint(share, camera.position);
    camera.quaternion.copy(this.look().slerp(camera.quaternion, share));
    aim(camera, lerp(this.fov, camera.fov, share), lerp(this.near, camera.near, share));
    this.publish(camera.position);
    // Ground here and at the other end.
    this.focus.vx = (this.home.x - this.focus.x) / LEAD;
    this.focus.vz = (this.home.z - this.focus.z) / LEAD;
    this.focus.low = true;
    return this.done === 1;
  }

  private look(): Quaternion {
    return this.quaternion.setFromEuler(this.euler.set(this.pitch + this.dip, this.yaw, this.roll));
  }

  private bend(height: number) {
    const { v0, v1, v2, v3 } = this.path;
    v0.copy(this.position);
    v1.copy(v0);
    v2.copy(v3);
    // The curve only climbs three quarters of what its handles say.
    const top = Math.max(v0.y, v3.y);
    v1.y += (Math.max(0, height - (top - v0.y)) * 4) / 3;
    v2.y += height === 0 ? 0 : ((top - v3.y + height) * 4) / 3;
  }

  private isFree(height: number): boolean {
    const { path, before, motion, physics, probe } = this;
    this.bend(height);
    before.copy(path.v0);
    for (let i = 1; i <= PATH_STEPS; i++) {
      path.getPoint(i / PATH_STEPS, motion);
      motion.sub(before);
      if (physics.castShape(before, UPRIGHT, motion, probe, 0, 1, false, undefined, GROUPS.drone)) return false;
      before.add(motion);
    }
    return true;
  }

  private publish(at: Vector3) {
    const { state, focus, velocity } = this;
    at.toArray(state.position);
    velocity.toArray(state.velocity);
    state.heading = this.yaw;
    state.pitch = this.pitch;
    state.height = at.y - this.groundHeight(at.x, at.z, at.y);
    focus.x = at.x;
    focus.z = at.z;
    focus.vx = velocity.x;
    focus.vz = velocity.z;
    focus.low = state.height < SOLID_FROM || useFlight.getState().offering;
  }

  /** Whether the drone cannot be at this place: off the map, or low over ground that is still loading. */
  private isClosed(x: number, z: number): boolean {
    return this.ground.isOutside(x, z) || (this.state.height < OPEN && this.ground.isMissing(x, z, true));
  }

  /** Slows down gently before the end of the map and before ground that is still loading. */
  private keepInside() {
    const { position: p, velocity: v } = this;
    const speed = Math.hypot(v.x, v.z);
    if (speed < 0.01) return;
    const dx = v.x / speed;
    const dz = v.z / speed;
    const reach = (speed * speed) / (2 * BRAKING) + MARGIN;
    let open = 0;
    let closed = Math.min(STRIDE, reach);
    while (!this.isClosed(p.x + dx * closed, p.z + dz * closed)) {
      if (closed === reach) return;
      open = closed;
      closed = Math.min(reach, closed + STRIDE);
    }
    // Exactly, or it would brake in jerks.
    while (closed - open > 0.05) {
      const middle = (open + closed) / 2;
      if (this.isClosed(p.x + dx * middle, p.z + dz * middle)) closed = middle;
      else open = middle;
    }
    const share = Math.min(1, Math.sqrt(2 * BRAKING * Math.max(0, open - MARGIN)) / speed);
    v.x *= share;
    v.z *= share;
  }

  /** Floats to a halt over the ground and under the ceiling. */
  private keepHeight() {
    const { position: p, velocity: v } = this;
    const here = this.groundHeight(p.x, p.z, p.y);
    const ahead = this.groundHeight(p.x + v.x * FORESIGHT, p.z + v.z * FORESIGHT, p.y);
    const floor = Math.max(here, ahead) + (this.ground.isMissing(p.x, p.z, true) ? OPEN : LOWEST);
    const ceiling = Math.min(here + HIGHEST, WALL_TOP);
    v.y = Math.min(v.y, Math.max(-10, (ceiling - p.y) * 0.9));
    v.y = Math.max(v.y, Math.min(15, (floor - p.y) * 4));
  }

  /** Every metre is swept, so no speed carries it through a wall; what is left of the motion goes on along it. */
  private slide(dt: number) {
    const { position, velocity, motion, normal, before } = this;
    this.knock = 0;
    motion.copy(velocity).multiplyScalar(dt);
    for (let i = 0; i < SLIDES && motion.lengthSq() > 1e-10; i++) {
      const hit = this.physics.castShape(position, UPRIGHT, motion, this.ball, SKIN, 1, false, undefined, GROUPS.drone);
      if (!hit) {
        position.add(motion);
        return;
      }
      position.addScaledVector(motion, hit.time_of_impact);
      motion.multiplyScalar(1 - hit.time_of_impact);
      const { x, y, z } = hit.normal1;
      const first = i === 0;
      if (first) before.set(x, y, z);
      normal.set(x, y, z);
      const into = velocity.dot(normal);
      if (into < 0) {
        this.knock = Math.max(this.knock, -into);
        velocity.addScaledVector(normal, -into);
      }
      motion.addScaledVector(normal, -Math.min(0, motion.dot(normal)));
      if (first || motion.dot(before) >= 0) continue;
      // Wedged between two walls: only the line where they meet is left.
      normal.cross(before).normalize();
      motion.projectOnVector(normal);
      velocity.projectOnVector(normal);
    }
  }
}

function aim(camera: PerspectiveCamera, fov: number, near: number) {
  if (Math.abs(camera.fov - fov) < 0.02 && Math.abs(camera.near - near) < 0.001) return;
  camera.fov = fov;
  camera.near = near;
  camera.updateProjectionMatrix();
}
