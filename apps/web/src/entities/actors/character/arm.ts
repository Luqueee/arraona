import { type Bone, MathUtils, type Object3D, Quaternion, Vector3 } from "three";

import * as Engine from "@arraona/engine";
import { type CarState } from "@arraona/shared";

import * as Pose from "./arm-poses";
import {
  AXIS_Y,
  AXIS_Z,
  bend,
  bendLimb,
  face,
  from,
  handTurn,
  knobAt,
  localTurn,
  newElbow,
  placeLimb,
  pole,
  reach,
  rotateWorld,
  shaft,
  shoulder,
  target,
  to,
  turn,
} from "./limb-ik";

const { clamp, lerp, smoothstep } = MathUtils;
export class Arm {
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
  /** How to hold the rim, one for each of Pose.ROLLS. */
  private holds: { closed: Engine.HandPose; open: Engine.HandPose }[] = [];
  /** Mirrored grip for the hand nearest the console. */
  lever: { closed: Engine.HandPose; open: Engine.HandPose } | null = null;
  /** Best roll for each rim angle, as a position between Pose.ROLLS. */
  private readonly rolls = new Float32Array(Pose.ROLL_COUNT);
  private readonly pose: Engine.HandPose = { position: new Vector3(), rotation: new Quaternion(), fingers: [] };
  /** Rim angle at which this hand would sit at nine or three. */
  private grip = 0;
  private regrip = 1;
  private from = 0;
  private to = 0;
  private rested = 0;

  /** Cache the arm bones and their rest transforms for this side. */
  constructor(figure: Engine.Figure, side: Engine.Side) {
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

  /** How far the seat has to slide for a comfortable elbow. */
  slack(wheel: Pose.Wheel): number {
    const a = this.lower.position.length(),
      b = this.hand.position.length();
    const wanted = Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(Pose.ELBOW));
    shoulder.setFromMatrixPosition(this.upper.matrixWorld);
    this.blend(0, 0);
    target.copy(this.pose.position).applyQuaternion(wheel.turned).add(wheel.centre);
    const flat = wanted ** 2 - (target.x - shoulder.x) ** 2 - (target.y - shoulder.y) ** 2;
    return target.z + Math.sqrt(Math.max(flat, 0)) - shoulder.z;
  }

  /** Takes the holds found for this car. */
  hold(shapes: readonly Engine.Hold[]) {
    this.holds = shapes.map(({ closed, open }) => ({ closed: this.model.pose(closed), open: this.model.pose(open) }));
    this.rolls.fill((Pose.ROLLS.length - 1) / 2);
  }

  /** Finds, for every rim angle, the roll that leaves the wrist straightest. The figure stands in the car's frame. */
  straighten(wheel: Pose.Wheel, slide: number) {
    const a = this.lower.position.length(),
      b = this.hand.position.length();
    const cost = new Float32Array(Pose.ROLLS.length);
    for (let i = 0; i < Pose.ROLL_COUNT; i++) {
      const angle = (i - (Pose.ROLL_COUNT - 1) / 2) * Pose.ROLL_STEP;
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
        Pose.ROLLS.length - 1,
      );
    }
    for (let round = 0; round < 3; round++) {
      let before = this.rolls[0]!;
      for (let i = 1; i < Pose.ROLL_COUNT - 1; i++) {
        const own = this.rolls[i]!;
        this.rolls[i] = before * 0.25 + own * 0.5 + this.rolls[i + 1]! * 0.25;
        before = own;
      }
    }
  }

  /** Mixes the stored holds for a rim angle; `opened` lets go of the rim. */
  private blend(angle: number, opened: number) {
    const place = clamp(angle / Pose.ROLL_STEP + (Pose.ROLL_COUNT - 1) / 2, 0, Pose.ROLL_COUNT - 1.001);
    const i = Math.floor(place);
    const roll = Math.min(lerp(this.rolls[i]!, this.rolls[i + 1]!, place - i), Pose.ROLLS.length - 1.001);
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
      this.regrip = Math.min(1, this.regrip + dt / Pose.REGRIP_TIME);
      if (!this.busy) this.grip = wheel - this.to;
      return lerp(this.from, this.to, smoothstep(this.regrip, 0.15, 0.85));
    }
    const up = this.sign * (wheel - this.grip);
    const angle = this.sign * clamp(up, -Pose.REACH_DOWN - 0.15, Pose.REACH_UP + 0.3);
    const straight = Math.abs(wheel) < 0.35;
    this.rested = straight && Math.abs(angle - wheel) > 0.3 ? this.rested + dt : 0;
    if (otherBusy || (up <= Pose.REACH_UP && up >= -Pose.REACH_DOWN && this.rested < Pose.RECENTRE_AFTER)) return angle;
    this.regrip = 0;
    this.rested = 0;
    this.from = angle;
    this.to = straight ? wheel : up > 0 ? -this.sign * Pose.REGRIP_TO : this.sign * Pose.REGRIP_TO * 0.4;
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
    const a = this.lower.position.length(),
      b = this.hand.position.length();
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
    rotateWorld(this.lower, localTurn.setFromAxisAngle(bend, twist * Pose.PRONATION));
    this.lower.updateMatrixWorld(true);
    face(this.hand, handTurn);
  }
}
