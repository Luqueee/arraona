import { type Bone, MathUtils, type Object3D, Quaternion, Vector3 } from "three";
import { type CarState, runtime } from "@arraona/shared";
import { type CarFittings, gearKnobPose, type Pedal, pedalPose } from "../vehicle/car-visual";
import * as Engine from "@arraona/engine";

/** How far a hand travels with the rim before it lets go and reaches back, radians: over the top, and down to the lap. */
const REACH_UP = 1.75;
const REACH_DOWN = 1.1;
/** Where it takes hold again, on the other side of nine or three o'clock. */
const REGRIP_TO = 0.6;
const REGRIP_TIME = 0.42;
/** Seconds a hand rests off nine or three on a straight wheel before it goes back there. */
const RECENTRE_AFTER = 0.5;
const HEAD_HIDDEN_WITHIN = 0.35;
/** Angle between upper arm and forearm that the seat is set for. */
const ELBOW = MathUtils.degToRad(131);
/** The seat slides this far forwards and backwards from where the car puts it. */
const SEAT_TRAVEL = [-0.09, 0.07] as const;
/** Part of the forearm's turn that happens along it; the wrist does the rest. */
const PRONATION = 0.7;
/** The hand may roll about the rim by this much to keep the wrist straight; holds are worked out at these angles. */
const ROLLS = [-45, -30, -15, 0, 15, 30, 45].map(MathUtils.degToRad);
/** Rim angles for which the best roll is worked out. */
const ROLL_STEP = MathUtils.degToRad(15);
const ROLL_COUNT = 17;

/** Heels rest this far below the hip joints. */
const FLOOR = 0.23;
/** Height of the ball of a foot that leans on a pedal. */
const BALL_HEIGHT = 0.1;

const { clamp, damp, lerp, smoothstep } = MathUtils;

const turn = new Quaternion();
const handTurn = new Quaternion();
const parentTurn = new Quaternion();
const localTurn = new Quaternion();
const shoulder = new Vector3();
const elbow = new Vector3();
const wrist = new Vector3();
const target = new Vector3();
const reach = new Vector3();
const bend = new Vector3();
const newElbow = new Vector3();
const pole = new Vector3();
const knobAt = new Vector3();
const shaft = new Vector3();
const from = new Vector3();
const to = new Vector3();

/** Rotates a bone by the shortest world-space turn that takes direction `a` to `b`. */
function aim(bone: Bone, a: Vector3, b: Vector3) {
  localTurn.setFromUnitVectors(from.copy(a).normalize(), to.copy(b).normalize());
  rotateWorld(bone, localTurn);
}

function rotateWorld(bone: Bone, rotation: Quaternion) {
  bone.parent!.getWorldQuaternion(parentTurn);
  bone.quaternion.premultiply(parentTurn).premultiply(rotation).premultiply(parentTurn.invert());
}

/**
 * Puts newElbow where a limb with these lengths bends on its way from shoulder to target, towards `pole`. An unreachable
 * target moves closer.
 */
function bendLimb(a: number, b: number, pole: Vector3) {
  reach.subVectors(target, shoulder);
  const d = clamp(reach.length(), Math.abs(a - b) + 0.001, (a + b) * 0.999);
  reach.normalize();
  bend.copy(pole).addScaledVector(reach, -pole.dot(reach)).normalize();
  const along = (a * a + d * d - b * b) / (2 * a * d);
  newElbow
    .copy(shoulder)
    .addScaledVector(reach, a * along)
    .addScaledVector(bend, a * Math.sqrt(Math.max(0, 1 - along * along)));
  target.copy(shoulder).addScaledVector(reach, d);
}

/** Turns both bones of a limb so that its end arrives at `target`. Leaves the direction of the lower one in `bend`. */
function placeLimb(upper: Bone, lower: Bone, end: Bone, pole: Vector3) {
  shoulder.setFromMatrixPosition(upper.matrixWorld);
  elbow.setFromMatrixPosition(lower.matrixWorld);
  wrist.setFromMatrixPosition(end.matrixWorld);
  bendLimb(shoulder.distanceTo(elbow), elbow.distanceTo(wrist), pole);
  aim(upper, elbow.sub(shoulder), bend.subVectors(newElbow, shoulder));
  upper.updateMatrixWorld(true);
  elbow.setFromMatrixPosition(lower.matrixWorld);
  wrist.setFromMatrixPosition(end.matrixWorld);
  aim(lower, wrist.sub(elbow), bend.subVectors(target, elbow));
  lower.updateMatrixWorld(true);
}

/** Gives a bone a rotation in world space. */
function face(bone: Bone, rotation: Quaternion) {
  bone.parent!.getWorldQuaternion(parentTurn).invert();
  bone.quaternion.multiplyQuaternions(parentTurn, rotation);
}

/** The steering wheel in the car: `turned` takes the rim's frame, z towards the driver, to the car's. */
interface Wheel {
  centre: Vector3;
  turned: Quaternion;
}

class Arm {
  readonly bones: Bone[];
  readonly model: Engine.HandModel;
  private readonly clavicle: Bone;
  private readonly upper: Bone;
  private readonly lower: Bone;
  private readonly hand: Bone;
  private readonly restHand: Quaternion;
  /** Where the elbow hangs, in the car's frame. */
  private readonly elbowSide: Vector3;
  private readonly sign: number;
  /** How to hold the rim, one for each of ROLLS. */
  private holds: { closed: Engine.HandPose; open: Engine.HandPose }[] = [];
  /** How to hold the gear knob; only the right hand does. */
  lever: { closed: Engine.HandPose; open: Engine.HandPose } | null = null;
  /** Best roll for each rim angle, as a position between ROLLS. */
  private readonly rolls = new Float32Array(ROLL_COUNT);
  private readonly pose: Engine.HandPose = { position: new Vector3(), rotation: new Quaternion(), fingers: [] };
  /** Rim angle at which this hand would sit at nine or three. */
  private grip = 0;
  private regrip = 1;
  private from = 0;
  private to = 0;
  private rested = 0;

  constructor(
    figure: Engine.Figure,
    private readonly side: Engine.Side,
  ) {
    this.sign = side === "r" ? 1 : -1;
    this.clavicle = figure.bone(`clavicle_${side}`);
    this.upper = figure.bone(`upperarm_${side}`);
    this.lower = figure.bone(`lowerarm_${side}`);
    this.hand = figure.bone(`hand_${side}`);
    this.model = new Engine.HandModel(figure.mesh("hands"), side);
    this.pose.fingers = this.model.fingerBones.map(() => new Quaternion());
    this.bones = [this.clavicle, this.upper, this.lower, this.hand];
    this.restHand = figure.restRotation(this.hand);
    this.elbowSide = new Vector3(this.sign * 0.7, -1, 0.1);
  }

  get busy() {
    return this.regrip < 1;
  }

  private get lengths(): [upper: number, lower: number] {
    return [this.lower.position.length(), this.hand.position.length()];
  }

  /** How far the seat has to slide for a comfortable elbow. */
  slack(wheel: Wheel): number {
    const [a, b] = this.lengths;
    const wanted = Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(ELBOW));
    shoulder.setFromMatrixPosition(this.upper.matrixWorld);
    this.blend(0, 0);
    target.copy(this.pose.position).applyQuaternion(wheel.turned).add(wheel.centre);
    const flat = wanted ** 2 - (target.x - shoulder.x) ** 2 - (target.y - shoulder.y) ** 2;
    return target.z + Math.sqrt(Math.max(flat, 0)) - shoulder.z;
  }

  /** Takes the holds found for this car. */
  hold(shapes: readonly Engine.Hold[]) {
    this.holds = shapes.map(({ closed, open }) => ({ closed: this.model.pose(closed), open: this.model.pose(open) }));
    this.rolls.fill((ROLLS.length - 1) / 2);
  }

  /** Finds, for every rim angle, the roll that leaves the wrist straightest. The figure stands in the car's frame. */
  straighten(wheel: Wheel, slide: number) {
    const [a, b] = this.lengths;
    const cost = new Float32Array(ROLLS.length);
    for (let i = 0; i < ROLL_COUNT; i++) {
      const angle = (i - (ROLL_COUNT - 1) / 2) * ROLL_STEP;
      turn.setFromAxisAngle(AXIS_Z, angle).premultiply(wheel.turned);
      this.holds.forEach(({ closed }, k) => {
        shoulder.setFromMatrixPosition(this.upper.matrixWorld);
        shoulder.z += slide;
        target.copy(closed.position).applyQuaternion(turn).add(wheel.centre);
        const away = shoulder.distanceTo(target) / (a + b);
        bendLimb(a, b, this.elbowSide);
        handTurn.multiplyQuaternions(turn, closed.rotation);
        this.model.pointing(handTurn, bend);
        cost[k] = bend.angleTo(from.subVectors(target, newElbow)) + Math.max(0, away - 0.97) * 30;
      });
      let best = 0;
      for (let k = 1; k < cost.length; k++) if (cost[k]! < cost[best]!) best = k;
      // The minimum of the parabola through the neighbours lies between two holds.
      const before = cost[Math.max(best - 1, 0)]!;
      const after = cost[Math.min(best + 1, cost.length - 1)]!;
      const curve = before + after - 2 * cost[best]!;
      this.rolls[i] = clamp(
        best + (curve > 1e-4 ? clamp((before - after) / (2 * curve), -0.5, 0.5) : 0),
        0,
        ROLLS.length - 1,
      );
    }
    for (let round = 0; round < 3; round++) {
      let before = this.rolls[0]!;
      for (let i = 1; i < ROLL_COUNT - 1; i++) {
        const own = this.rolls[i]!;
        this.rolls[i] = before * 0.25 + own * 0.5 + this.rolls[i + 1]! * 0.25;
        before = own;
      }
    }
  }

  /** Mixes the stored holds for a rim angle; `opened` lets go of the rim. */
  private blend(angle: number, opened: number) {
    const place = clamp(angle / ROLL_STEP + (ROLL_COUNT - 1) / 2, 0, ROLL_COUNT - 1.001);
    const i = Math.floor(place);
    const roll = Math.min(lerp(this.rolls[i]!, this.rolls[i + 1]!, place - i), ROLLS.length - 1.001);
    const k = Math.floor(roll);
    const t = roll - k;
    const a = this.holds[k]!;
    const b = this.holds[k + 1]!;
    this.pose.position.lerpVectors(a.closed.position, b.closed.position, t);
    this.pose.rotation.slerpQuaternions(a.closed.rotation, b.closed.rotation, t);
    for (let f = 0; f < this.pose.fingers.length; f++) {
      const out = this.pose.fingers[f]!.slerpQuaternions(a.closed.fingers[f]!, b.closed.fingers[f]!, t);
      if (opened > 0) out.slerp(a.open.fingers[f]!, opened);
    }
  }

  /** Angle of the hand around the rim, from nine or three. */
  private slide(wheel: number, otherBusy: boolean, dt: number): number {
    if (this.busy) {
      this.regrip = Math.min(1, this.regrip + dt / REGRIP_TIME);
      if (!this.busy) this.grip = wheel - this.to;
      return lerp(this.from, this.to, smoothstep(this.regrip, 0.15, 0.85));
    }
    const up = this.sign * (wheel - this.grip);
    const angle = this.sign * clamp(up, -REACH_DOWN - 0.15, REACH_UP + 0.3);
    const straight = Math.abs(wheel) < 0.35;
    this.rested = straight && Math.abs(angle - wheel) > 0.3 ? this.rested + dt : 0;
    if (otherBusy || (up <= REACH_UP && up >= -REACH_DOWN && this.rested < RECENTRE_AFTER)) return angle;
    this.regrip = 0;
    this.rested = 0;
    this.from = angle;
    this.to = straight ? wheel : up > 0 ? -this.sign * REGRIP_TO : this.sign * REGRIP_TO * 0.4;
    return angle;
  }

  /**
   * `turned` and `centre` are the wheel's, in world space. `away` is how far the hand has gone to the gear lever, whose
   * knob is at knobAt with its shaft along `shaft`, both in the car's frame.
   */
  update(
    wheel: number,
    otherBusy: boolean,
    centre: Vector3,
    turned: Quaternion,
    root: Object3D,
    car: CarState,
    dt: number,
    away: number,
  ) {
    if (this.holds.length === 0) return;
    // The rim turns on without a hand that is away: it comes back to where nine or three is by then.
    if (away > 0.9) {
      this.regrip = 1;
      this.grip = Math.abs(wheel) < 0.35 ? 0 : wheel;
    }
    const angle = this.slide(wheel, otherBusy || away > 0, dt);
    const opened = this.busy ? smoothstep(this.regrip, 0, 0.25) * (1 - smoothstep(this.regrip, 0.72, 1)) : 0;
    turn.setFromAxisAngle(AXIS_Z, angle).premultiply(turned);
    this.blend(angle, opened);
    target.copy(this.pose.position);
    // Off the rim while it travels: outwards and towards the driver.
    target.x += this.sign * opened * 0.035;
    target.z += opened * 0.03;
    target.applyQuaternion(turn).add(centre);
    handTurn.multiplyQuaternions(turn, this.pose.rotation);
    if (away > 0 && this.lever) {
      const { closed, open } = this.lever;
      const t = smoothstep(away, 0, 1);
      turn.setFromUnitVectors(AXIS_Y, shaft).premultiply(root.quaternion);
      from.copy(closed.position).applyQuaternion(turn);
      to.copy(knobAt);
      // A small arc over the console and towards the driver, clear of the wheel.
      const arc = Math.sin(t * Math.PI);
      to.y += arc * 0.05;
      to.z += arc * 0.05;
      to.applyQuaternion(root.quaternion);
      to.x += car.position[0];
      to.y += car.position[1];
      to.z += car.position[2];
      target.lerp(from.add(to), t);
      handTurn.slerp(localTurn.multiplyQuaternions(turn, closed.rotation), t);
      const near = smoothstep(away, 0.65, 1);
      const free = smoothstep(away, 0, 0.3);
      for (let i = 0; i < this.pose.fingers.length; i++) {
        localTurn.slerpQuaternions(open.fingers[i]!, closed.fingers[i]!, near);
        this.pose.fingers[i]!.slerp(localTurn, free);
      }
    }
    this.place(root.quaternion);
    const { fingerBones } = this.model;
    for (let i = 0; i < fingerBones.length; i++) fingerBones[i]!.quaternion.copy(this.pose.fingers[i]!);
  }

  /** Brings the wrist to `target` and the hand to `handTurn`, both in world space. */
  private place(carTurn: Quaternion) {
    // The shoulder follows a hand that is far away.
    shoulder.setFromMatrixPosition(this.upper.matrixWorld);
    const [a, b] = this.lengths;
    const short = reach.subVectors(target, shoulder).length() - 0.95 * (a + b);
    if (short > 0) {
      from.setFromMatrixPosition(this.clavicle.matrixWorld);
      bend.subVectors(shoulder, from);
      const length = bend.length();
      bend.cross(reach).normalize();
      rotateWorld(this.clavicle, localTurn.setFromAxisAngle(bend, Math.min(short / length, 0.4)));
      this.clavicle.updateMatrixWorld(true);
    }
    placeLimb(this.upper, this.lower, this.hand, pole.copy(this.elbowSide).applyQuaternion(carTurn));
    // Turning the hand over is the forearm's work: give it the part of the turn that runs along it.
    this.lower.getWorldQuaternion(localTurn).multiply(this.restHand).invert().premultiply(handTurn);
    bend.normalize();
    const along = localTurn.x * bend.x + localTurn.y * bend.y + localTurn.z * bend.z;
    let twist = 2 * Math.atan2(along, localTurn.w);
    twist = Math.atan2(Math.sin(twist), Math.cos(twist));
    rotateWorld(this.lower, localTurn.setFromAxisAngle(bend, twist * PRONATION));
    this.lower.updateMatrixWorld(true);
    face(this.hand, handTurn);
  }
}

/** A leg whose foot can leave the pose of the clip for a pedal. */
class Leg {
  readonly bones: Bone[];
  private readonly thigh: Bone;
  private readonly calf: Bone;
  private readonly foot: Bone;
  private readonly toes: Bone;
  /** Of the foot bone in the rest pose: its turn, and the way from the ball of the foot to the ankle. */
  private readonly restFoot: Quaternion;
  private readonly ankle: Vector3;
  private readonly restToes: Quaternion;
  /** From the heel to the ball of the foot. */
  private readonly soleLength: number;

  constructor(figure: Engine.Figure, side: Engine.Side) {
    this.thigh = figure.bone(`thigh_${side}`);
    this.calf = figure.bone(`calf_${side}`);
    this.foot = figure.bone(`foot_${side}`);
    this.toes = figure.bone(`ball_${side}`);
    this.bones = [this.thigh, this.calf, this.foot, this.toes];
    const rest = figure.restPose(this.foot);
    this.restFoot = new Quaternion().setFromRotationMatrix(rest);
    const { x, heel, ball: front } = figure.build.sole;
    this.soleLength = heel.z - front.z;
    const ball = new Vector3(side === "r" ? x : -x, front.y, front.z);
    this.ankle = new Vector3().setFromMatrixPosition(rest).sub(ball);
    this.restToes = figure.restRotation(this.toes);
  }

  /**
   * Puts the ball of the foot on `ball`, a point in the car's frame, with the heel on the floor behind it. `weight`
   * mixes that with the pose of the clip, `lift` raises the foot on its way.
   */
  press(ball: Vector3, floor: number, weight: number, lift: number, root: Object3D, car: CarState) {
    if (weight < 0.001) return;
    const pitch = Math.asin(clamp((ball.y - floor) / this.soleLength, 0, 0.94));
    turn.setFromAxisAngle(AXIS_X, pitch).premultiply(root.quaternion);
    target.copy(ball);
    target.y += lift;
    target.applyQuaternion(root.quaternion);
    target.x += car.position[0];
    target.y += car.position[1];
    target.z += car.position[2];
    target.add(from.copy(this.ankle).applyQuaternion(turn));
    handTurn.multiplyQuaternions(turn, this.restFoot);

    // The knee stays in the plane it has in the clip.
    shoulder.setFromMatrixPosition(this.thigh.matrixWorld);
    pole.setFromMatrixPosition(this.calf.matrixWorld);
    wrist.setFromMatrixPosition(this.foot.matrixWorld);
    this.foot.getWorldQuaternion(localTurn);
    pole.sub(shoulder.lerp(wrist, 0.5));
    target.lerpVectors(wrist, target, weight);
    handTurn.slerpQuaternions(localTurn, handTurn, weight);
    placeLimb(this.thigh, this.calf, this.foot, pole);
    face(this.foot, handTurn);
    this.toes.quaternion.slerp(this.restToes, weight);
  }
}

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);

/** Posture of the driver: seat, arms on the wheel, spine and head. */
export class Driving {
  private readonly left: Arm;
  private readonly right: Arm;
  private readonly leftLeg: Leg;
  private readonly rightLeg: Leg;
  /** Right foot: 0 on the throttle, 1 on the brake. Left foot: 0 on its rest, 1 on the clutch. */
  private braking = 0;
  private clutching = 0;
  private readonly foot = new Vector3();
  private readonly sole = new Vector3();
  private readonly neck: Bone;
  private readonly head: Bone;
  private readonly spine: Bone;
  private readonly seat = new Vector3();
  private readonly wheel: Wheel = { centre: new Vector3(), turned: new Quaternion() };
  /** The car she has just sat down in; her hands and seat are fitted to it on the next frame. */
  private unfitted: CarFittings | null = null;
  private fittings: CarFittings | null = null;
  private ratio = 0;
  /** The rim her hands are fitted to. */
  private rim = { radius: 0, thickness: 0 };
  private readonly centre = new Vector3();
  private readonly turned = new Quaternion();
  private readonly up = new Vector3();
  private readonly ahead = new Vector3();
  private readonly spin = new Quaternion();
  /** Bones turned on top of the clip. The mixer skips values that did not change, so they are put back by hand. */
  private readonly touched: { bone: Bone; posed: Quaternion }[];
  private look = 0;
  private sway = 0;

  constructor(private readonly figure: Engine.Figure) {
    this.left = new Arm(figure, "l");
    this.right = new Arm(figure, "r");
    this.leftLeg = new Leg(figure, "l");
    this.rightLeg = new Leg(figure, "r");
    const { closed, open } = this.right.model.grasp(Engine.knob, Engine.knobApproach());
    this.right.lever = { closed: this.right.model.pose(closed), open: this.right.model.pose(open) };
    this.neck = figure.bone("neck_01");
    this.head = figure.bone("head");
    this.spine = figure.bone("spine_01");
    const limbs = [this.left, this.right, this.leftLeg, this.rightLeg].flatMap(({ bones }) => bones);
    this.touched = [this.spine, this.neck, this.head, ...limbs].map((bone) => ({
      bone,
      posed: bone.quaternion.clone(),
    }));
    Engine.setWeight(figure.action("drive"), 1);
    // The car's own caster stands for everything in it.
    figure.root.traverse((node) => {
      node.castShadow = false;
    });
  }

  /** Moves the driver to the seat of another car. */
  sit(fittings: CarFittings) {
    this.unfitted = fittings;
  }

  private takeRim(radius: number, thickness: number) {
    this.rim = { radius, thickness };
    const surface = Engine.rim(radius, thickness);
    const { model } = this.right;
    const hold = (i: number, near?: Engine.Hold) =>
      model.grasp(surface, Engine.rimApproach(radius, thickness, ROLLS[i]!), near);
    // Each hold starts from its neighbour's, so that they can be mixed.
    const middle = (ROLLS.length - 1) / 2;
    const holds: Engine.Hold[] = [];
    holds[middle] = hold(middle);
    for (let i = middle + 1; i < ROLLS.length; i++) holds[i] = hold(i, holds[i - 1]);
    for (let i = middle - 1; i >= 0; i--) holds[i] = hold(i, holds[i + 1]);
    this.left.hold(holds);
    this.right.hold(holds);
  }

  /** Sets the hands to the rim and slides the seat until the arms are comfortably bent. */
  private fit(fittings: CarFittings) {
    this.unfitted = null;
    this.fittings = fittings;
    const { seat } = fittings;
    this.ratio = seat.ratio;
    this.wheel.turned.setFromAxisAngle(AXIS_X, -seat.wheelTilt);
    this.wheel.centre.set(0, 0, seat.rimOffset).applyQuaternion(this.wheel.turned);
    this.wheel.centre.x += seat.wheel[0];
    this.wheel.centre.y += seat.wheel[1];
    this.wheel.centre.z += seat.wheel[2];
    const { root } = this.figure;
    root.position.set(...seat.hip);
    root.quaternion.identity();
    root.updateMatrixWorld(true);
    // Finding the holds takes a few hundred milliseconds; most changes of fittings leave the rim as it was.
    if (seat.wheelRadius !== this.rim.radius || seat.rimThickness !== this.rim.thickness)
      this.takeRim(seat.wheelRadius, seat.rimThickness);
    let slide = 0;
    // The best roll depends on where the shoulders are, and the seat on the hold.
    for (let i = 0; i < 3; i++) {
      slide = clamp((this.left.slack(this.wheel) + this.right.slack(this.wheel)) / 2, SEAT_TRAVEL[0], SEAT_TRAVEL[1]);
      this.left.straighten(this.wheel, slide);
      this.right.straighten(this.wheel, slide);
    }
    this.seat.set(...seat.hip);
    this.seat.z += slide;
  }

  private press(
    { clutch, brake, throttle }: NonNullable<CarFittings["pedals"]>,
    floor: number,
    car: CarState,
    dt: number,
  ) {
    const { root } = this.figure;
    if (car.brake > 0.02) this.braking = damp(this.braking, 1, 14, dt);
    else if (car.throttle > 0.02) this.braking = damp(this.braking, 0, 14, dt);
    // On the clutch before it goes down, off it once it is up.
    this.clutching = damp(this.clutching, car.shift.clutch > 0.01 || car.shift.hand > 0.05 ? 1 : 0, 16, dt);
    this.onPedal(throttle, car.throttle, floor);
    from.copy(this.foot);
    this.onPedal(brake, car.brake, floor);
    this.foot.lerpVectors(from, this.foot, this.braking);
    this.rightLeg.press(this.foot, floor, 1, Math.sin(this.braking * Math.PI) * 0.03, root, car);
    this.onPedal(clutch, car.shift.clutch, floor);
    this.leftLeg.press(this.foot, floor, this.clutching, Math.sin(this.clutching * Math.PI) * 0.03, root, car);
  }

  /** Point of a pedal under the ball of the foot, as high on its face as a heel on the floor puts it. */
  private onPedal(pedal: Pedal, pressed: number, floor: number) {
    pedalPose(pedal, pressed, this.foot, this.sole);
    const higher = clamp(floor + BALL_HEIGHT - this.foot.y, 0, 0.04);
    this.foot.y += higher;
    this.foot.z -= (higher * this.sole.y) / this.sole.z;
  }

  update(car: CarState, camera: Object3D, dt: number) {
    const { root, mixer, headParts } = this.figure;
    // The player's own seat is empty while she is on foot.
    root.visible = car !== runtime.car || runtime.mode === "car" || (runtime.mode === "fly" && !runtime.person.visible);
    if (!root.visible) return;
    for (const { bone, posed } of this.touched) bone.quaternion.copy(posed);
    mixer.update(dt);
    for (const { bone, posed } of this.touched) posed.copy(bone.quaternion);
    if (this.unfitted) this.fit(this.unfitted);
    root.quaternion.fromArray(car.quaternion);
    root.position.copy(this.seat).applyQuaternion(root.quaternion);
    root.position.x += car.position[0];
    root.position.y += car.position[1];
    root.position.z += car.position[2];

    // The same wheel CarVisual turns the steering wheel by.
    const steer = car.wheels[0]!.steer;
    this.up.set(0, 1, 0).applyQuaternion(root.quaternion);
    this.ahead.set(0, 0, 1).applyQuaternion(root.quaternion);

    // Shoulders give way to the outside of the bend.
    this.sway = damp(this.sway, clamp(steer * car.speed * Math.abs(car.speed) * 0.0022, -0.07, 0.07), 4, dt);
    root.updateMatrixWorld(true);
    rotateWorld(this.spine, this.spin.setFromAxisAngle(this.ahead, -this.sway));
    this.look = damp(this.look, clamp(steer * 1.1, -0.45, 0.45), 5, dt);
    rotateWorld(this.neck, this.spin.setFromAxisAngle(this.up, this.look * 0.35));
    this.neck.updateMatrixWorld(true);
    rotateWorld(this.head, this.spin.setFromAxisAngle(this.up, this.look * 0.65));
    this.spine.updateMatrixWorld(true);

    this.centre.copy(this.wheel.centre).applyQuaternion(root.quaternion);
    this.centre.x += car.position[0];
    this.centre.y += car.position[1];
    this.centre.z += car.position[2];
    this.turned.multiplyQuaternions(root.quaternion, this.wheel.turned);
    const wheel = steer * this.ratio;
    const { lever, pedals, seat } = this.fittings!;
    const away = lever ? clamp(car.shift.hand, 0, 1) : 0;
    if (lever) gearKnobPose(lever, car.shift, knobAt, shaft);
    this.left.update(wheel, this.right.busy || away > 0, this.centre, this.turned, root, car, dt, 0);
    this.right.update(wheel, this.left.busy, this.centre, this.turned, root, car, dt, away);
    if (pedals) this.press(pedals, seat.hip[1] - FLOOR, car, dt);

    // Joint at the base of the skull; the eyes are 9 cm above and ahead.
    from.setFromMatrixPosition(this.head.matrixWorld).addScaledVector(this.up, 0.06).addScaledVector(this.ahead, -0.06);
    const inside = to.setFromMatrixPosition(camera.matrixWorld).distanceTo(from) < HEAD_HIDDEN_WITHIN;
    for (const part of headParts) part.visible = !inside;
  }
}
