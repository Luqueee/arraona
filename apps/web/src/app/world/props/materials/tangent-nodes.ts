import { cross, dFdx, dFdy, float, max, select } from "three/tsl";
import type { Node } from "three/webgpu";

/** Perturb a view normal using the top-row-first texture's tangent frame. */
export function surfaceNormal(eye: Node<"vec3">, normal: Node<"vec3">, coords: Node<"vec2">, sample: Node<"vec3">) {
  const q0 = dFdx(eye);
  const q1 = dFdy(eye);
  const s0 = dFdx(coords);
  const s1 = dFdy(coords);
  const a = cross(q1, normal);
  const b = cross(normal, q0);
  const tangent = a.mul(s0.x).add(b.mul(s1.x));
  const bitangent = a.mul(s0.y).add(b.mul(s1.y));
  const size = max(tangent.dot(tangent), bitangent.dot(bitangent));
  const relief = tangent
    .mul(sample.x)
    .sub(bitangent.mul(sample.y))
    .mul(size.max(float(1e-12)).inverseSqrt());
  return select(size.equal(0), normal, relief.add(normal.mul(sample.z)).normalize());
}
