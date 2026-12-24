import { type Matrix4, Vector3 } from "three";
import { emit } from "../destruction/particles";

/** Pieces for each square metre of glass. */
const DENSITY = 160;
const SPOTS = 8;
const at = new Vector3();
const out = new Vector3();

/** A pane or a lamp falls to pieces. `min` and `max` hold it in the frame of the car, which stands and moves as told. */
export function scatterGlass(min: readonly number[], max: readonly number[], pose: Matrix4, velocity: Vector3) {
  const wide = Math.max(max[0]! - min[0]!, max[2]! - min[2]!);
  const pieces = Math.ceil(Math.min(70, Math.max(10, wide * (max[1]! - min[1]!) * DENSITY)) / SPOTS);
  for (let i = 0; i < SPOTS; i++) {
    // Along the diagonals, which stay near the pane however it leans.
    const across = (i + 0.5) / SPOTS;
    at.set(
      min[0]! + (max[0]! - min[0]!) * across,
      min[1]! + (max[1]! - min[1]!) * Math.random(),
      min[2]! + (max[2]! - min[2]!) * across,
    );
    out.set(at.x, 0.2, at.z).normalize().transformDirection(pose);
    at.applyMatrix4(pose);
    emit("glass", at.x, at.y, at.z, velocity.x * 0.7 + out.x, velocity.y + out.y, velocity.z * 0.7 + out.z, pieces);
  }
}
