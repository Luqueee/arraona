import { type Box3, Matrix4 } from "three";

/** Fit the tread to the suspension radius before instancing. X is the axle:
 * retain the authored rim offset and width, even on dished wheels. */
export function wheelFit({ min, max }: Box3, radius: number) {
  const y = (2 * radius) / (max.y - min.y);
  const z = (2 * radius) / (max.z - min.z);
  return new Matrix4().makeScale(1, y, z).setPosition(0, -0.5 * (min.y + max.y) * y, -0.5 * (min.z + max.z) * z);
}
