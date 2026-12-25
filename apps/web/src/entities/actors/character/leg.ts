import { type Bone, MathUtils, type Object3D, Quaternion, Vector3 } from "three";

import * as Engine from "@arraona/engine";
import { type CarState } from "@arraona/shared";

import { AXIS_X, face, from, handTurn, localTurn, placeLimb, pole, shoulder, target, turn, wrist } from "./limb-ik";

const { clamp } = MathUtils;
/** A leg whose foot can leave the pose of the clip for a pedal. */
export class Leg {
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

  /** Bind the leg to its hip, knee and foot. */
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
