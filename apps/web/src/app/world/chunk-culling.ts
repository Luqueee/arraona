import { Box3, Frustum, Matrix4, Vector3, type Plane } from "three";

export const frustum = new Frustum();
export const cascade = new Frustum();
export const projection = new Matrix4();
export const eye = new Vector3();
export const closest = new Vector3();
export const toSun = new Vector3();
export const swept = new Box3();
export const order: number[] = [];
export const away: number[] = [];
const clipping = frustum.planes.slice();

/** Test the support corner. Swapping min and max tests the opposite corner for containment. */
function behind(plane: Plane, min: Vector3, max: Vector3) {
  const { x, y, z } = plane.normal;
  return x * (x < 0 ? min.x : max.x) + y * (y < 0 ? min.y : max.y) + z * (z < 0 ? min.z : max.z) + plane.constant < 0;
}

/** Return -1 for a rejected group. Only planes cutting the group can reject individual pieces. */
export function clippingPlanes({ min, max }: Box3) {
  let count = 0;
  for (const plane of frustum.planes) {
    if (behind(plane, min, max)) return -1;
    if (behind(plane, max, min)) clipping[count++] = plane;
  }
  return count;
}

export function outside({ min, max }: Box3, count: number) {
  for (let i = 0; i < count; i++) {
    if (behind(clipping[i]!, min, max)) return true;
  }
  return false;
}

/** Test the corner furthest outside each plane, not just the one nearest the interior. */
export function containsBox(volume: Frustum, { min, max }: Box3): boolean {
  for (const plane of volume.planes) {
    if (behind(plane, max, min)) return false;
  }
  return true;
}

export function withinReach({ min, max }: Box3, limitSq: number): boolean {
  const x = Math.max(Math.abs(min.x - eye.x), Math.abs(max.x - eye.x));
  const y = Math.max(Math.abs(min.y - eye.y), Math.abs(max.y - eye.y));
  const z = Math.max(Math.abs(min.z - eye.z), Math.abs(max.z - eye.z));
  return x * x + y * y + z * z < limitSq;
}
