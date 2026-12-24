import type RapierModule from "@dimforge/rapier3d-compat";
import { CAR } from "../contracts";
import type { CarSize } from "../contracts";
import { GROUPS } from "./physics/colliders";
import type { Rapier } from "./physics/colliders";

/** The simple body of every car that nobody plays: a box that yaws and slides, for traffic and for parked cars. */

const G = 9.81;
/** Look this far ahead for a crash, seconds: long enough to swap the body before first contact. */
export const FORESIGHT = 0.08;
const CLEARANCE = 0.12;
/** Deceleration of a braked car along and across its wheels, in g. */
const DRAG_ALONG = 0.32;
const DRAG_ACROSS = 0.75;

export function createCarBody(R: Rapier, physics: RapierModule.World, type: RapierModule.RigidBodyType) {
  const body = physics.createRigidBody(
    new R.RigidBodyDesc(type)
      .setEnabled(false)
      .setCcdEnabled(true)
      // Such a car is drawn without roll of its own, so the body only yaws; its pitch follows the ground.
      .enabledRotations(false, true, false)
      .setAngularDamping(1.6),
  );
  const collider = physics.createCollider(
    R.ColliderDesc.roundCuboid(CAR.width / 2 - 0.14, CAR.height / 2 - 0.2, CAR.length / 2 - 0.14, 0.12)
      // High enough to clear the slope it stands on; dragWheels() does the work of the tyres.
      .setTranslation(0, CAR.height / 2 + 0.06, 0)
      .setMass(CAR.mass)
      .setFriction(0.05)
      .setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(0.12)
      .setCollisionGroups(GROUPS.traffic),
    body,
  );
  return { body, collider };
}

/** Slows a velocity as the tyres of a car do that stands on its brakes. @param share of the usual force. */
export function dragWheels(v: { x: number; z: number }, heading: number, share: number, dt: number) {
  const fx = -Math.sin(heading);
  const fz = -Math.cos(heading);
  const along = v.x * fx + v.z * fz;
  const across = v.x * -fz + v.z * fx;
  const drag = share * G * dt;
  const nextAlong = Math.sign(along) * Math.max(0, Math.abs(along) - DRAG_ALONG * drag);
  const nextAcross = Math.sign(across) * Math.max(0, Math.abs(across) - DRAG_ACROSS * drag);
  v.x = fx * nextAlong - fz * nextAcross;
  v.z = fz * nextAlong + fx * nextAcross;
}

/** Whether the outline of a car of the usual size, `d` away from another, touches it, or nearly. */
export function outlinesMeet(dx: number, dz: number, heading: number, otherHeading: number, size: CarSize): boolean {
  const fx = -Math.sin(heading);
  const fz = -Math.cos(heading);
  const px = -Math.sin(otherHeading);
  const pz = -Math.cos(otherHeading);
  // Separating axes: length and width of each car.
  return !(
    separated(dx, dz, px, pz, size.length, fx, fz, CAR) ||
    separated(dx, dz, -pz, px, size.width, fx, fz, CAR) ||
    separated(dx, dz, fx, fz, CAR.length, px, pz, size) ||
    separated(dx, dz, -fz, fx, CAR.width, px, pz, size)
  );
}

/** Whether two car outlines `d` apart leave a gap along the axis `a` of one of them, `own` long; `f` and `other` are the second. */
function separated(
  dx: number,
  dz: number,
  ax: number,
  az: number,
  own: number,
  fx: number,
  fz: number,
  other: CarSize,
): boolean {
  const reach = Math.abs(ax * fx + az * fz) * other.length + Math.abs(ax * -fz + az * fx) * other.width;
  return Math.abs(dx * ax + dz * az) > (own + reach) / 2 + CLEARANCE;
}
