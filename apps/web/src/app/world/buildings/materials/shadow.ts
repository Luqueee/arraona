import { cameraProjectionMatrix, float, normalWorld, positionWorld, select, uniform, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

/** Displaces shadow casters along the shadow camera's depth axis by the filter footprint. */
export function buildingShadow(direction: Node<"vec3">) {
  const mapSize = uniform(4096);
  const cosine = normalWorld.normalize().dot(direction);
  const texel = float(2).div(cameraProjectionMatrix.mul(vec4(1, 0, 0, 0)).x.mul(mapSize));
  const slope = float(1).sub(cosine.mul(cosine)).max(0).sqrt().div(cosine.abs().max(0.001)).min(12);
  const offset = select(cosine.greaterThan(0), float(-0.02).sub(texel.mul(slope).mul(2.5)), float(0.05));
  return { position: positionWorld.add(direction.mul(offset)), mapSize };
}
