import type RapierModule from "@dimforge/rapier3d-compat";
import type { CarSize, CarState } from "../contracts";
import { easedThrottle, rearGrip, slideMoment } from "./assists";
import type { Situation } from "./assists";
import type { CarSpec } from "./carSpecs";
import { GROUPS, headingQuaternion } from "./physics/colliders";
import type { Rapier } from "./physics/colliders";
import { Drivetrain } from "./drivetrain";
import type { SurfaceFeel, SurfaceMap } from "./surfaceMap";
import { Tyre, tyreSpec } from "./tyre";
import { Wading } from "./wading";
import type { WaterLevel } from "./wading";

export interface DriveControls {
  /** 0-1 each. Which pedal they press depends on the direction of travel. */
  forward: number;
  back: number;
  /** -1 right to 1 left. */
  steer: number;
  handbrake: boolean;
  /** They come from keys, which only know all or nothing, so they need the hands and feet of a driver. */
  keys: boolean;
}

const G = 9.81;
/** Whoever is at the wheel, kg. */
const DRIVER = 75;

/** The car moves in this many steps of its own for each one of the world. */
const SUBSTEPS = 8;

/** Vertical spring and damper of a tyre, N/m and N s/m. */
const TYRE_SPRING = 230_000;
const TYRE_DAMPER = 500;
/** Bump stop and the end of the damper, N/m. */
const BUMP_STOP = 160_000;
const DROOP_STOP = 60_000;
/** Dampers give way above this speed, m/s, to this share of their rate: a kerb must not lift the car. */
const DAMPER_KNEE = 0.25;
const DAMPER_FADE = 0.35;
/** The probes that feel the ground sit this share of the radius ahead of the hub and behind it. */
const PROBE = 0.6;
/** Height above the hub from which they look down, metres. */
const PROBE_FROM = 0.4;
const WHEEL_INERTIA = 1.45;

/** Slip, as a multiple of the best one, that the anti-lock aims at in front and at the back, which has to keep the car straight. */
const ANTI_LOCK = [1.05, 0.85] as const;
/** It looks this far ahead, seconds: a wheel that is already spinning up again needs no more release. */
const ANTI_LOCK_FORESIGHT = 0.03;
/** Change of pressure for the slip it is off by, and its fastest, shares of full per second; and where it stops working, m/s. */
const ANTI_LOCK_GAIN = 20;
const ANTI_LOCK_RELEASE = 30;
const ANTI_LOCK_APPLY = 12;
const ANTI_LOCK_FROM = 1.8;

// The hands. Everything here is what a driver does, not what the car does.
/** Distance by which the ground force trails the steering axis, metres: caster, and what the tyre adds until it slides. */
const CASTER_TRAIL = 0.024;
const TYRE_TRAIL = 0.03;
/** Joints, rack and column give way to that force, N m per radian of both front wheels together (an estimate). */
const STEERING_STIFFNESS = 23_000;
/** Resistance of the steering to the wheels turning by themselves, N m s, and friction, N m. */
const STEERING_DAMPER = 170;
const STEERING_FRICTION = 14;
/** The fastest a wheel turns in someone's hands and slipping through them, rad/s at the road wheels. */
const HANDS_RATE = 1.15;
const LOOSE_RATE = 1.7;
/** How hard loose hands still pull towards the middle, N m per radian. */
const LOOSE_CENTRE = 60;
/** The bend that a held key asks for uses this share of the grip, and leaves the front tyres this share of their best slip. */
const KEY_GRIP = 0.85;
const KEY_SLIP = 0.75;
/** With the wheel fully turned a held key presses the throttle this much less: a foot knows what a bend can take. */
const KEY_EASE = 0.3;
/** Nobody floors it backwards either. */
const KEY_REVERSE = 0.45;

/** The foot rests on the brake as a car left to itself rolls out: fully below the first speed, not at all above the second, m/s. */
const COAST_BRAKE = 0.1;
const COAST_SPEEDS = [3, 8] as const;
/** At walking pace it stops the car altogether. */
const HOLD_BRAKE = 0.25;
const HOLD_BELOW = 0.9;

/** Slip speed at which rubber starts to smoke and where it smokes most, m/s. */
const SMOKE_SLIP = 3;
const FULL_SMOKE_SLIP = 8;
/** Seconds of full slip before the smoke is thick, and for it to stop. */
const HEAT_UP = 0.45;
const COOL_DOWN = 0.35;

const HALF_AIR_DENSITY = 0.6;
/** The electronic limit closes the throttle over the last bit of speed, m/s. */
const LIMIT_RANGE = 0.5;
const RECOVER_AFTER = 3;

export interface Wheel {
  front: boolean;
  /** -1 left, 1 right. */
  side: -1 | 1;
  omega: number;
  load: number;
  contact: boolean;
  /** How far the wheel hangs below its place in a car at rest, metres. */
  drop: number;
  spin: number;
  steer: number;
  /** Of the tread, metres. */
  width: number;
  /** Where the tyre meets the ground, world space. Only meaningful with `contact`. */
  patch: { x: number; y: number; z: number };
  surface: SurfaceFeel;
  /** How hard the tread scrubs, 0-1: marks and noise come from it. */
  scrub: number;
  /** Builds up while the tread slides and is what makes it smoke, 0-1. */
  heat: number;
}

/** What one corner of the car needs besides what the rest of the game sees of its wheel. */
interface Corner {
  wheel: Wheel;
  axle: 0 | 1;
  tyre: Tyre;
  /** Hub of the car at rest, in the car's frame. */
  hub: Vec;
  /** Share of the engine's torque. */
  share: number;
  inertia: number;
  spring: number;
  bump: number;
  rebound: number;
  /** Load on it at rest, N. */
  rest: number;
  /** Rolling radius, and that of the unloaded tyre, metres. */
  radius: number;
  free: number;
  /** Speed at which the wheel leaves the body, m/s. */
  dropRate: number;
  /** Height of the place at rest over the ground, metres. */
  gap: number;
  /** Anti-lock pressure, 0-1. */
  pressure: number;
  /** Slip that the anti-lock saw last. */
  slip: number;
  /** Lift of the suspension links, N. */
  jack: number;
  /** For the current step, world space: hub and contact from the centre of mass, and the axes of the tread. */
  arm: Vec;
  reach: Vec;
  normal: Vec;
  ahead: Vec;
  aside: Vec;
  /** Speed of the hub along the car's vertical, m/s. */
  lift: number;
  sprung: number;
}

interface Vec {
  x: number;
  y: number;
  z: number;
}

const vec = (x = 0, y = 0, z = 0): Vec => ({ x, y, z });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y + a.z * b.z;
/** Part of the speed of a point at `arm` that goes along `axis`. */
const speedAlong = (v: Vec, w: Vec, arm: Vec, axis: Vec) =>
  (v.x + w.y * arm.z - w.z * arm.y) * axis.x +
  (v.y + w.z * arm.x - w.x * arm.z) * axis.y +
  (v.z + w.x * arm.y - w.y * arm.x) * axis.z;
const approach = (value: number, target: number, step: number) =>
  value < target ? Math.min(target, value + step) : Math.max(target, value - step);
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const ramp = (value: number, from: number, to: number) => clamp((value - from) / (to - from), 0, 1);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Lower shell with a chamfered nose and tail so kerbs and ramps pass under the bumpers. */
function lowerShell({ size, clearance, cabin }: CarSpec): Float32Array {
  const w = size.width / 2;
  const l = size.length / 2;
  const nose = clearance + 0.08;
  const points: number[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      points.push(sx * (w - 0.1), clearance, sz * (l - 0.55));
      points.push(sx * (w - 0.28), nose, sz * (l - 0.03), sx * (w - 0.28), cabin.belt - 0.12, sz * l);
      points.push(sx * w, nose, sz * (l - 0.4), sx * w, cabin.belt + 0.01, sz * (l - 0.45));
    }
  }
  return new Float32Array(points);
}

function glasshouse({ size, cabin }: CarSpec): Float32Array {
  const points: number[] = [];
  for (const sx of [-1, 1]) {
    const belt = sx * cabin.beltHalfWidth;
    const roof = sx * cabin.roofHalfWidth;
    points.push(belt, cabin.belt, cabin.beltFrom, belt, cabin.belt, cabin.beltTo);
    points.push(roof, size.height, cabin.roofFrom, roof, size.height - 0.04, cabin.roofTo);
  }
  return new Float32Array(points);
}

/** The most that slowTo() takes off, m/s2. */
const SLOWING = 30;

export class Vehicle {
  readonly body: RapierModule.RigidBody;
  placement = 0;
  readonly size: CarSize;
  /** With the driver, kg. */
  readonly mass: number;
  readonly drivetrain: Drivetrain;
  readonly wading: Wading;
  readonly wheels: Wheel[];
  /** Slides are held for the driver, as nothing in the car would. */
  easy = false;
  /** Pedal positions after smoothing. */
  throttle = 0;
  brake = 0;
  /** Signed forward speed, m/s. */
  speed = 0;
  /** Angle from the bonnet to the direction of travel, radians, positive to the left. */
  slide = 0;
  /** Tyre slip strong enough to hear, 0-1: on paving it squeals, on loose ground it scrabbles. */
  squeal = 0;
  scrabble = 0;
  /** Shaking that the surface passes to the car, 0-1, and how often it hits, Hz. */
  rumble = 0;
  rumbleRate = 0;
  /** Brakes locked and clutch in, as on a starting line. */
  held = false;
  /** The driver has the handbrake pulled. */
  private handbrake = false;
  /** Largest contact impulse of the last step as a velocity change, m/s. */
  impact = 0;
  /** Mean angle of the front wheels, radians, positive to the left. */
  steer = 0;
  readonly position = vec();
  readonly rotation = { x: 0, y: 0, z: 0, w: 1 };
  readonly velocity = vec();
  /** World-space body axes. */
  readonly right = vec(1, 0, 0);
  readonly up = vec(0, 1, 0);
  readonly forward = vec(0, 0, -1);

  private readonly corners: Corner[];
  private readonly ray: RapierModule.Ray;
  /** Velocity handed to the solver, which only contacts change: tells knocks from ordinary forces. */
  readonly expected = vec();
  private readonly spin = vec();
  private readonly com = vec();
  private readonly force = vec();
  private readonly torque = vec();
  private readonly situation: Situation;
  private readonly lock: number;
  /** Speed that the driven wheels gain for every N m s that the engine sends them. */
  private yielding = 0;
  private eased = 1;
  /** Direction of travel in the last step, and how fast it turns. */
  private course = 0;
  private courseRate = 0;
  private yawRate = 0;
  private reverseHold = 0;
  private overturned = 0;
  private occupied = false;

  constructor(
    R: Rapier,
    private readonly physics: RapierModule.World,
    private readonly surfaces: SurfaceMap,
    readonly spec: CarSpec,
    water: WaterLevel,
  ) {
    const { size, frontShare, suspension, tyres, frontDrive } = spec;
    this.size = size;
    this.mass = size.mass + DRIVER;
    this.drivetrain = new Drivetrain(spec.engine, spec.gearbox);
    this.wading = new Wading(water, size, spec.clearance, this.mass, spec.inertia);
    // Behind the front axle by the share of the weight that the rear one carries.
    const centre = { x: 0, y: spec.comHeight, z: size.wheelbase * (0.5 - frontShare) };
    this.body = physics.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setAdditionalMassProperties(this.mass, centre, spec.inertia, { x: 0, y: 0, z: 0, w: 1 })
        // Gravity acts in the car's own, finer steps, together with the springs that carry it.
        .setGravityScale(0)
        .setCcdEnabled(true),
    );
    for (const points of [lowerShell(spec), glasshouse(spec)]) {
      const hull = R.ColliderDesc.convexHull(points);
      if (!hull) throw new Error("Degenerate car hull");
      physics.createCollider(
        hull.setDensity(0).setFriction(0.25).setRestitution(0.12).setCollisionGroups(GROUPS.car),
        this.body,
      );
    }
    this.ray = new R.Ray(vec(), vec(0, -1, 0));

    this.corners = [];
    for (const axle of [0, 1] as const) {
      const front = axle === 0;
      const rest = (this.mass * G * (front ? frontShare : 1 - frontShare)) / 2;
      const spring = (rest / G) * (2 * Math.PI * suspension.frequency[axle]) ** 2;
      const critical = 2 * Math.sqrt((spring * rest) / G);
      for (const side of [-1, 1] as const) {
        const wheel: Wheel = {
          front,
          side,
          omega: 0,
          load: 0,
          contact: false,
          drop: 0,
          spin: 0,
          steer: 0,
          width: tyres.width[axle],
          patch: vec(),
          surface: surfaces.at(0, 0),
          scrub: 0,
          heat: 0,
        };
        this.corners.push({
          wheel,
          axle,
          tyre: new Tyre(tyreSpec(spec, axle)),
          hub: vec((side * size.track) / 2, size.wheelRadius, ((front ? -1 : 1) * size.wheelbase) / 2),
          share: (front ? frontDrive : 1 - frontDrive) / 2,
          inertia: WHEEL_INERTIA,
          spring,
          bump: critical * suspension.bump,
          rebound: critical * suspension.rebound,
          rest,
          radius: tyres.radius[axle],
          free: size.wheelRadius + rest / TYRE_SPRING,
          dropRate: 0,
          gap: Infinity,
          pressure: 1,
          slip: 0,
          jack: 0,
          arm: vec(),
          reach: vec(),
          normal: vec(0, 1, 0),
          ahead: vec(),
          aside: vec(),
          lift: 0,
          sprung: 0,
        });
      }
    }
    this.wheels = this.corners.map(({ wheel }) => wheel);
    // The outer front wheel runs along the turning circle.
    const outer = Math.sqrt(Math.max(1, (spec.turningCircle / 2) ** 2 - size.wheelbase ** 2));
    this.lock = Math.atan(size.wheelbase / (outer - size.track / 2));
    this.situation = {
      speed: 0,
      slide: 0,
      steer: 0,
      throttle: 0,
      handbrake: false,
      wheelAngle: 0,
      rpm: 0,
      wheelspin: 0,
      slip: 0,
      yawRate: 0,
      courseRate: 0,
    };
  }

  /** Puts the car in the world or takes it out. */
  setPresent(present: boolean) {
    this.body.setEnabled(present);
  }

  get present(): boolean {
    return this.body.isEnabled();
  }

  get heading(): number {
    return Math.atan2(-this.forward.x, -this.forward.z);
  }

  /** Stands the car on its wheels, at rest. */
  place(x: number, y: number, z: number, heading: number) {
    this.placement++;
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation(headingQuaternion(heading), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const corner of this.corners) {
      const { wheel } = corner;
      wheel.omega = wheel.drop = 0;
      wheel.scrub = wheel.heat = 0;
      corner.dropRate = corner.jack = 0;
      corner.pressure = 1;
      corner.tyre.reset();
    }
    this.steer = 0;
    this.overturned = 0;
    this.throttle = 0;
    this.brake = 0;
    this.wading.dry();
    if (this.occupied) this.drivetrain.start();
    this.readBody();
  }

  setOccupied(occupied: boolean) {
    this.occupied = occupied;
    if (!occupied) this.drivetrain.stop();
    else if (!this.drivetrain.running && !this.wading.drowned) this.drivetrain.start();
  }

  private readBody() {
    const { body, rotation: q, right, up, forward, velocity: v, spin: w } = this;
    body.translation(this.position);
    body.rotation(q);
    body.linvel(v);
    body.angvel(w);
    body.worldCom(this.com);
    right.x = 1 - 2 * (q.y * q.y + q.z * q.z);
    right.y = 2 * (q.x * q.y + q.w * q.z);
    right.z = 2 * (q.x * q.z - q.w * q.y);
    up.x = 2 * (q.x * q.y - q.w * q.z);
    up.y = 1 - 2 * (q.x * q.x + q.z * q.z);
    up.z = 2 * (q.y * q.z + q.w * q.x);
    forward.x = -2 * (q.x * q.z + q.w * q.y);
    forward.y = -2 * (q.y * q.z - q.w * q.x);
    forward.z = -1 + 2 * (q.x * q.x + q.y * q.y);
    this.speed = dot(v, forward);
    this.yawRate = dot(w, up);
    const across = dot(v, right);
    // At walking pace the direction of travel is noise, and in reverse there is no slide to hold.
    this.slide =
      this.speed < -1 ? 0 : Math.atan2(-across, Math.max(0, this.speed)) * ramp(Math.hypot(this.speed, across), 2, 5);
  }

  /** Takes away the speed the car has towards (nx, nz), as when it pins someone against a wall. */
  arrest(nx: number, nz: number) {
    const towards = this.velocity.x * nx + this.velocity.z * nz;
    if (towards <= 0) return;
    const { force } = this;
    force.x = -nx * towards * this.mass;
    force.y = 0;
    force.z = -nz * towards * this.mass;
    this.body.applyImpulse(force, true);
  }

  /** Takes speed off until no more than `limit` is left, as fast as SLOWING allows. */
  slowTo(limit: number, dt: number) {
    const { force, velocity } = this;
    const speed = Math.hypot(velocity.x, velocity.z);
    if (speed <= limit) return;
    const share = Math.min(1 - limit / speed, (SLOWING * dt) / speed) * this.mass;
    force.x = -velocity.x * share;
    force.y = 0;
    force.z = -velocity.z * share;
    this.body.applyImpulse(force, true);
  }

  /** Runs before the physics step. */
  update(dt: number, controls: DriveControls) {
    if (!this.present) return;
    if (this.occupied) this.body.wakeUp();
    else if (this.body.isSleeping()) {
      this.drivetrain.control(dt, 0, 0, 0, 0, false, true, 1);
      this.squeal = this.scrabble = this.rumble = 0;
      return;
    }
    this.readBody();
    const course = Math.atan2(-this.velocity.x, -this.velocity.z);
    this.courseRate += (wrap(course - this.course) / dt - this.courseRate) * (1 - Math.exp(-dt * 13));
    this.course = course;
    this.handbrake = this.occupied && controls.handbrake;
    const handbrake = this.handbrake || !this.occupied;
    this.pedals(dt, controls);
    this.hands(dt, controls);
    this.gears(dt, controls, handbrake);
    this.feelGround();
    this.move(dt, controls, handbrake);
    this.wear(dt);
    this.wade(dt);
    this.expected.x = this.velocity.x;
    this.expected.y = this.velocity.y;
    this.expected.z = this.velocity.z;
    this.body.setLinvel(this.velocity, false);
    this.body.setAngvel(this.spin, false);
  }

  /** Runs after the physics step. */
  afterStep(dt: number) {
    if (!this.present) return;
    const { velocity: v, expected } = this;
    this.readBody();
    this.impact = this.body.isSleeping() ? 0 : Math.hypot(v.x - expected.x, v.y - expected.y, v.z - expected.z);
    this.overturned = this.up.y < 0.35 && Math.abs(this.speed) < 3 ? this.overturned + dt : 0;
  }

  get needsRecovery(): boolean {
    return this.overturned >= RECOVER_AFTER;
  }

  /** The feet. */
  private pedals(dt: number, { forward, back, steer, keys }: DriveControls) {
    const { drivetrain, speed } = this;
    let throttle = 0;
    let brake = 0;
    if (this.held) {
      throttle = forward;
    } else if (this.occupied && drivetrain.manual) {
      throttle = forward;
      brake = back;
    } else if (this.occupied) {
      if (drivetrain.gear < 0) {
        throttle = back;
        brake = forward;
        if (forward > 0 && speed > -0.5) drivetrain.selectReverse(false);
      } else {
        throttle = forward;
        brake = back;
        // A short stop before reversing keeps a hard stop from turning into reverse.
        this.reverseHold = back > 0 && forward === 0 && speed < 0.4 ? this.reverseHold + dt : 0;
        if (this.reverseHold > 0.22) drivetrain.selectReverse(true);
      }
    }
    if (drivetrain.gear < 0) throttle *= clamp((speed + 9.5) / 1.5, 0, 1) * (keys && !this.held ? KEY_REVERSE : 1);
    if (keys && !this.easy && speed > 3) throttle *= 1 - KEY_EASE * Math.abs(steer);
    // Left-foot braking exists only for those who shift for themselves.
    const pressed = brake > 0 && !drivetrain.manual ? 0 : throttle;
    this.throttle = approach(this.throttle, pressed, dt * (pressed > this.throttle ? 7 : 10));
    this.brake = approach(this.brake, brake, dt * (brake > this.brake ? 9 : 12));
  }

  /** The hands on the wheel, or the wheel slipping through them. */
  private hands(dt: number, { steer, keys }: DriveControls) {
    const { lock, corners, slide, spec } = this;
    const { wheelbase, track } = this.size;
    // The ground turns the wheels to where the front of the car is going.
    let ground = 0;
    for (let i = 0; i < 2; i++) {
      const { tyre } = corners[i]!;
      ground += tyre.across * (CASTER_TRAIL + TYRE_TRAIL * Math.max(0, 1 - tyre.slip));
    }
    ground *= ramp(this.speed, 0.5, 3);
    if (this.occupied) {
      const v = Math.abs(this.speed);
      let wanted: number;
      const pull = ground - LOOSE_CENTRE * this.steer;
      const free = (Math.sign(pull) * Math.max(0, Math.abs(pull) - STEERING_FRICTION)) / STEERING_DAMPER;
      if (steer === 0) {
        wanted = this.steer + clamp(free, -LOOSE_RATE, LOOSE_RATE) * dt;
        // Nobody lets go of the wheel of a car that hardly moves: it is turned back.
        wanted = approach(wanted, 0, HANDS_RATE * dt * (1 - ramp(v, 3, 9)));
      } else {
        let limit = lock;
        if (keys) {
          // As much as the front tyres can use at this speed, and little more.
          const bend = Math.atan((wheelbase * G * KEY_GRIP * spec.tyres.grip[0]) / Math.max(1, v * v));
          limit = Math.min(lock, bend + (KEY_SLIP * spec.tyres.peakAngle[0] * Math.PI) / 180);
        }
        // Turning the way the wheels have already gone adds to it, as in catching a slide.
        const nose = this.speed > 3 ? Math.atan2(-this.noseSpeed(), this.speed) : 0;
        const gone =
          keys && nose * steer > 0 ? nose * ramp(Math.abs(slide), 0.08, 0.2) * Math.min(1, 3 * Math.abs(steer)) : 0;
        const target = clamp(steer * limit + gone, -lock, lock);
        // Hands that go the way the ground pulls let the wheel run.
        const rate = clamp((target - this.steer) * 14, -HANDS_RATE + Math.min(0, free), HANDS_RATE + Math.max(0, free));
        wanted = this.steer + rate * dt;
      }
      if (this.easy)
        wanted = approach(
          wanted,
          clamp(slide * spec.help.countersteer + steer * 0.2, -lock, lock),
          ramp(Math.abs(slide), 0.12, 0.35) * 1.5 * dt,
        );
      this.steer = clamp(wanted, -lock, lock);
    }

    // Ackermann: the inner wheel turns tighter.
    const turn = Math.tan(this.steer + ground / STEERING_STIFFNESS) / wheelbase;
    for (const { wheel } of corners) {
      wheel.steer = wheel.front ? Math.atan((wheelbase * turn) / (1 + (turn * wheel.side * track) / 2)) : 0;
    }
  }

  /** Speed at which the front axle moves to the right. */
  private noseSpeed(): number {
    return dot(this.velocity, this.right) - this.yawRate * this.size.wheelbase * (1 - this.spec.frontShare);
  }

  private gears(dt: number, { steer, keys }: DriveControls, handbrake: boolean) {
    const { drivetrain, corners, situation: s, spec, throttle } = this;
    let driven = 0;
    let slip = 0;
    this.yielding = 0;
    for (const { wheel, share, tyre } of corners) {
      driven += share * wheel.omega;
      if (share > 0) slip = Math.max(slip, tyre.slipAlong);
    }
    const { radius } = corners[2]!;
    s.speed = this.speed;
    s.slide = this.slide;
    s.steer = steer;
    s.throttle = throttle;
    s.handbrake = handbrake || !keys;
    s.wheelAngle = this.steer;
    s.rpm = drivetrain.rpm;
    s.wheelspin = ((corners[2]!.wheel.omega + corners[3]!.wheel.omega) / 2) * radius - this.speed;
    s.slip = slip;
    s.yawRate = this.yawRate;
    s.courseRate = this.courseRate;
    this.eased = this.easy && keys ? easedThrottle(spec, s, this.eased) : 1;
    const allowed = this.eased * clamp((spec.topSpeed - this.speed) / LIMIT_RANGE, 0, 1);
    const rolling = Math.hypot(this.velocity.x, this.velocity.z) / radius;
    // The handbrake needs the clutch pressed, or it would stall the engine.
    const pressed = handbrake || this.held;
    drivetrain.control(
      dt,
      throttle,
      driven,
      rolling,
      this.steer,
      Math.abs(this.slide) > 0.17 || handbrake,
      pressed,
      allowed,
    );
    // The gear ratio stays fixed through all wheel substeps.
    for (const corner of corners) {
      const { share } = corner;
      corner.inertia = WHEEL_INERTIA + drivetrain.inertia * share;
      if (share > 0) this.yielding += (share * share) / corner.inertia;
    }
  }

  /** Finds the ground under each wheel, and the axes in which its tyre works. */
  private feelGround() {
    const { physics, ray, corners, com, position: p, right, up, forward } = this;
    const reach = PROBE_FROM + this.size.wheelRadius + this.spec.suspension.travel[1] + 0.25;
    ray.dir.x = -up.x;
    ray.dir.y = -up.y;
    ray.dir.z = -up.z;
    for (const corner of corners) {
      const { hub, arm, reach: r, normal: n, ahead: f, aside: s, wheel } = corner;
      const { patch } = wheel;
      const hx = p.x + right.x * hub.x + up.x * hub.y - forward.x * hub.z;
      const hy = p.y + right.y * hub.x + up.y * hub.y - forward.y * hub.z;
      const hz = p.z + right.z * hub.x + up.z * hub.y - forward.z * hub.z;
      arm.x = hx - com.x;
      arm.y = hy - com.y;
      arm.z = hz - com.z;
      let gap = Infinity;
      const probe = PROBE * corner.free;
      const rise = corner.free - Math.sqrt(corner.free * corner.free - probe * probe);
      for (let i = -1; i < 2; i++) {
        ray.origin.x = hx + up.x * PROBE_FROM + forward.x * probe * i;
        ray.origin.y = hy + up.y * PROBE_FROM + forward.y * probe * i;
        ray.origin.z = hz + up.z * PROBE_FROM + forward.z * probe * i;
        const hit = physics.castRayAndGetNormal(ray, reach, true, undefined, GROUPS.wheels);
        if (!hit) continue;
        const height = hit.timeOfImpact - PROBE_FROM + (i === 0 ? 0 : rise);
        if (height >= gap || dot(hit.normal, up) < 0.3) continue;
        gap = height;
        n.x = hit.normal.x;
        n.y = hit.normal.y;
        n.z = hit.normal.z;
      }
      corner.gap = gap;
      if (gap === Infinity) {
        n.x = up.x;
        n.y = up.y;
        n.z = up.z;
        gap = corner.free;
      }
      r.x = arm.x - up.x * gap;
      r.y = arm.y - up.y * gap;
      r.z = arm.z - up.z * gap;
      patch.x = r.x + com.x;
      patch.y = r.y + com.y;
      patch.z = r.z + com.z;
      wheel.surface = this.surfaces.at(patch.x, patch.z);

      const cos = Math.cos(wheel.steer);
      const sin = Math.sin(wheel.steer);
      f.x = forward.x * cos - right.x * sin;
      f.y = forward.y * cos - right.y * sin;
      f.z = forward.z * cos - right.z * sin;
      const d = dot(f, n);
      f.x -= n.x * d;
      f.y -= n.y * d;
      f.z -= n.z * d;
      const inv = 1 / (Math.hypot(f.x, f.y, f.z) || 1);
      f.x *= inv;
      f.y *= inv;
      f.z *= inv;
      s.x = f.y * n.z - f.z * n.y;
      s.y = f.z * n.x - f.x * n.z;
      s.z = f.x * n.y - f.y * n.x;
    }
  }

  /** Share of the pedal's travel that the driver's foot presses the brake, touched or not. */
  private braking(): number {
    if (this.held) return 1;
    if (this.throttle > 0 || this.brake > 0) return this.brake;
    const pace = Math.abs(this.speed);
    if (pace < HOLD_BELOW) return HOLD_BRAKE;
    const downhill = (Math.max(0, -this.forward.y * Math.sign(this.speed)) * this.mass * G) / this.spec.brakes.pedal;
    return (COAST_BRAKE + downhill) * (1 - ramp(pace, COAST_SPEEDS[0], COAST_SPEEDS[1]));
  }

  /** Springs, tyres, engine, brakes and air over one step of the world. Leaves the new velocities in the vectors. */
  private move(dt: number, controls: DriveControls, handbrake: boolean) {
    const { corners, velocity: v, spin: w, up, right, forward, force, torque, spec, drivetrain, mass } = this;
    const { suspension, brakes, inertia: I, size } = spec;
    const h = dt / SUBSTEPS;
    const pedal = this.braking() * brakes.pedal * 0.5;
    const anti = Math.abs(this.speed) > ANTI_LOCK_FROM;
    const helped = this.easy ? rearGrip(this.situation) : 1;
    const moment = this.easy && this.occupied && this.grounded() > 2 ? slideMoment(spec, this.situation) : 0;
    const [travelUp, travelDown] = suspension.travel;
    const biased = (spec.torqueBias - 1) / (spec.torqueBias + 1) / 2;
    for (const corner of corners) {
      corner.lift = speedAlong(v, w, corner.arm, up) - corner.dropRate;
    }

    for (let step = 0; step < SUBSTEPS; step++) {
      force.x = force.z = 0;
      force.y = -mass * G;
      torque.x = up.x * moment;
      torque.y = up.y * moment;
      torque.z = up.z * moment;
      const air = Math.hypot(v.x, v.y, v.z) * HALF_AIR_DENSITY;
      const ahead = dot(v, forward);
      force.x -= v.x * air * spec.dragArea;
      force.y -= v.y * air * spec.dragArea;
      force.z -= v.z * air * spec.dragArea;

      let driven = 0;
      for (let i = 0; i < 4; i++) {
        const corner = corners[i]!;
        const { wheel, axle, tyre, arm, reach, normal: n, ahead: f, aside: s } = corner;
        const { surface } = wheel;
        const opposite = corners[i ^ 1]!.wheel;
        const rising = speedAlong(v, w, arm, up);
        const dropping = rising - corner.lift;
        const pace = Math.abs(dropping);
        const damped =
          Math.sign(dropping) * (Math.min(pace, DAMPER_KNEE) + DAMPER_FADE * Math.max(0, pace - DAMPER_KNEE));
        const { drop } = wheel;
        let spring =
          corner.rest -
          corner.spring * drop -
          (dropping < 0 ? corner.bump : corner.rebound) * damped +
          suspension.antiRoll[axle] * (opposite.drop - drop);
        if (drop < -travelUp) spring += BUMP_STOP * (-travelUp - drop);
        else if (drop > travelDown) spring -= DROOP_STOP * (drop - travelDown);

        let load = 0;
        const closing = corner.gap === Infinity ? 0 : speedAlong(v, w, arm, n) / dot(up, n);
        const squash = corner.free - (corner.gap - drop);
        if (squash > 0) load = Math.max(0, TYRE_SPRING * squash - TYRE_DAMPER * (closing - dropping));
        wheel.load = load;
        wheel.contact = load > 0;
        const lifted = spring + corner.jack;
        corner.lift += ((load - lifted) / suspension.unsprung) * h;
        // Implicit in the new speed of the hub, so the stiff tyre spring stays stable.
        wheel.drop = drop + (rising - corner.lift) * h;
        corner.gap += closing * h;

        if (load > 0) {
          const grip = surface.grip * (axle === 1 ? helped : 1);
          const over = speedAlong(v, w, reach, f);
          const aside = speedAlong(v, w, reach, s);
          tyre.update(h, load, grip, surface.slide, wheel.omega * corner.radius, over, aside);
        } else tyre.reset();
        const { along, across } = tyre;
        // The links lean on the body: against roll by the height of the roll centre, against pitch by their slant.
        corner.jack =
          (-2 * wheel.side * across * suspension.rollCentre[axle]) / size.track +
          (axle === 0 ? -along : along) * suspension.antiPitch[axle];
        corner.sprung = lifted;

        const px = f.x * along + s.x * across;
        const py = f.y * along + s.y * across;
        const pz = f.z * along + s.z * across;
        const lift = HALF_AIR_DENSITY * spec.liftArea[axle] * 0.5 * ahead * ahead;
        const qx = n.x * lifted + up.x * lift;
        const qy = n.y * lifted + up.y * lift;
        const qz = n.z * lifted + up.z * lift;
        force.x += px + qx;
        force.y += py + qy;
        force.z += pz + qz;
        torque.x += reach.y * pz - reach.z * py + arm.y * qz - arm.z * qy;
        torque.y += reach.z * px - reach.x * pz + arm.z * qx - arm.x * qz;
        torque.z += reach.x * py - reach.y * px + arm.x * qy - arm.y * qx;

        wheel.omega -= (along * corner.radius * h) / corner.inertia;
        driven += corner.share * wheel.omega;
      }

      const pushed = drivetrain.turn(h, driven, this.yielding);
      for (let axle = 0; axle < 4; axle += 2) {
        const left = corners[axle]!;
        const other = corners[axle + 1]!;
        if (left.share === 0) continue;
        const own = left.inertia;
        const half = pushed * left.share;
        // The differential passes torque to the slower wheel, in proportion to what goes through it.
        const most = Math.abs(2 * half) * biased;
        const passed = clamp(((left.wheel.omega - other.wheel.omega) * own) / 2, -most, most);
        left.wheel.omega += (half - passed) / own;
        other.wheel.omega += (half + passed) / own;
      }

      for (const corner of corners) {
        const { wheel, tyre, axle } = corner;
        let pressing = pedal * (axle === 0 ? brakes.frontShare : 1 - brakes.frontShare);
        if (anti && pressing > 0) {
          const slip = -tyre.slipAlong * Math.sign(this.speed);
          const spare = ANTI_LOCK[axle] - slip - ((slip - corner.slip) / h) * ANTI_LOCK_FORESIGHT;
          corner.slip = slip;
          const rate = clamp(spare * ANTI_LOCK_GAIN, -ANTI_LOCK_RELEASE, ANTI_LOCK_APPLY);
          corner.pressure = clamp(corner.pressure + rate * h, 0.05, 1);
          pressing *= corner.pressure;
        } else corner.pressure = 1;
        if (handbrake && axle === 1) pressing += brakes.handbrake * 0.5;
        pressing += wheel.load * wheel.surface.drag;
        wheel.omega = approach(wheel.omega, 0, (pressing * corner.radius * h) / corner.inertia);
        wheel.spin += wheel.omega * h;
      }

      v.x += (force.x / mass) * h;
      v.y += (force.y / mass) * h;
      v.z += (force.z / mass) * h;
      const pitch = (dot(torque, right) / I.x) * h;
      const yaw = (dot(torque, up) / I.y) * h;
      const roll = (-dot(torque, forward) / I.z) * h;
      w.x += right.x * pitch + up.x * yaw - forward.x * roll;
      w.y += right.y * pitch + up.y * yaw - forward.y * roll;
      w.z += right.z * pitch + up.z * yaw - forward.z * roll;
    }
    for (const corner of corners) {
      corner.dropRate = speedAlong(v, w, corner.arm, up) - corner.lift;
    }
  }

  private grounded(): number {
    let grounded = 0;
    for (const { contact } of this.wheels) if (contact) grounded++;
    return grounded;
  }

  /** What the tyres leave to hear, see and feel. */
  private wear(dt: number) {
    let squeal = 0;
    let scrabble = 0;
    let rumble = 0;
    let pitch = 0;
    for (const { wheel, tyre, rest } of this.corners) {
      const { surface } = wheel;
      if (!wheel.contact) {
        wheel.scrub = 0;
        wheel.heat = approach(wheel.heat, 0, dt / COOL_DOWN);
        continue;
      }
      rumble += surface.rumble / 4;
      pitch += surface.pitch / 4;
      const pressed = Math.min(1, wheel.load / rest);
      const past = ramp(tyre.slip, 1, 2.2);
      wheel.scrub = ramp(tyre.scrub, 0.8, 5.8) * past * pressed;
      const burning = ramp(tyre.scrub, SMOKE_SLIP, FULL_SMOKE_SLIP) * past * pressed;
      wheel.heat = approach(wheel.heat, burning, dt / (burning > wheel.heat ? HEAT_UP : COOL_DOWN));
      if (surface.loose) scrabble += wheel.scrub;
      else squeal += wheel.scrub * surface.grip;
    }
    this.squeal = Math.min(1, squeal / 2);
    this.scrabble = Math.min(1, scrabble / 2);
    const pace = Math.abs(this.speed);
    this.rumble = rumble * clamp(pace / 9, 0, 1);
    this.rumbleRate = pitch > 0 ? Math.min(45, pace / pitch) : 0;
  }

  private wade(dt: number) {
    const { wading, drivetrain } = this;
    wading.update(dt, this.position, this.com, this.right, this.up, this.forward, this.velocity, this.spin);
    if (wading.drowned) {
      if (drivetrain.running) drivetrain.stop();
    } else if (this.occupied && !drivetrain.running) drivetrain.start();
    if (wading.depth === 0) return;
    // Wet rubber neither smokes nor squeals, and leaves no mark.
    this.squeal = 0;
    for (const { wheel } of this.corners) wheel.scrub = wheel.heat = 0;
  }

  writeState(state: CarState) {
    state.speed = this.speed;
    state.throttle = this.throttle;
    state.brake = this.brake;
    state.handbrake = this.handbrake;
    state.rpm = this.drivetrain.rpm;
    state.gear = this.drivetrain.gear;
    state.boost = this.drivetrain.boost;
    Object.assign(state.shift, this.drivetrain.hand.shift);
  }
}
