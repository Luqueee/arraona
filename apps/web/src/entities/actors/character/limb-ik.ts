import { type Bone, MathUtils, Quaternion, Vector3 } from "three";

const { clamp } = MathUtils;
export const turn = new Quaternion();
export const handTurn = new Quaternion();
const parentTurn = new Quaternion();
export const localTurn = new Quaternion();
export const shoulder = new Vector3();
const elbow = new Vector3();
export const wrist = new Vector3();
export const target = new Vector3();
export const reach = new Vector3();
export const bend = new Vector3();
export const newElbow = new Vector3();
export const pole = new Vector3();
export const knobAt = new Vector3();
export const shaft = new Vector3();
export const from = new Vector3();
export const to = new Vector3();
/** Rotates a bone by the shortest world-space turn that takes direction `a` to `b`. */
function aim(bone: Bone, a: Vector3, b: Vector3) {
  localTurn.setFromUnitVectors(from.copy(a).normalize(), to.copy(b).normalize());
  rotateWorld(bone, localTurn);
}

/** Apply a world-space rotation relative to the current parent transform. */
export function rotateWorld(bone: Bone, rotation: Quaternion) {
  bone.parent!.getWorldQuaternion(parentTurn);
  bone.quaternion.premultiply(parentTurn).premultiply(rotation).premultiply(parentTurn.invert());
}

/**
 * Puts newElbow where a limb with these lengths bends on its way from shoulder to target, towards `pole`. An unreachable
 * target moves closer.
 */
export function bendLimb(a: number, b: number, pole: Vector3) {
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
export function placeLimb(upper: Bone, lower: Bone, end: Bone, pole: Vector3) {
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
export function face(bone: Bone, rotation: Quaternion) {
  bone.parent!.getWorldQuaternion(parentTurn).invert();
  bone.quaternion.multiplyQuaternions(parentTurn, rotation);
}
export const AXIS_X = new Vector3(1, 0, 0);
export const AXIS_Y = new Vector3(0, 1, 0);
export const AXIS_Z = new Vector3(0, 0, 1);
