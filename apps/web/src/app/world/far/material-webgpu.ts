import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import {
  attribute,
  float,
  floor,
  fract,
  fwidth,
  max,
  min,
  mix,
  pow,
  reference,
  smoothstep,
  step,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { IUniform } from "three";

/** Filter window bands down to their average coverage when they become subpixel. */
function band(x: Node<"float">, from: number, to: number, width: Node<"float">) {
  const covered = min(x.add(width.mul(0.5)), to)
    .sub(max(x.sub(width.mul(0.5)), from))
    .div(width)
    .clamp(0, 1);
  return mix(covered, float(to - from), smoothstep(0.4, 1.1, width));
}

/** Distant painted buildings and their independently lit windows. */
export function createVolumeNodeMaterial(night: IUniform<number>) {
  const material = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  const paint = attribute("aColor", "vec4").rgb;
  const wall = uv();
  const cell = vec2(wall.x.div(2.9), wall.y.sub(0.3).div(3.2));
  const width = max(fwidth(cell), vec2(1e-4));
  const at = fract(cell);
  const glass = band(at.x, 0.3, 0.7, width.x)
    .mul(band(at.y, 0.25, 0.8, width.y))
    .mul(step(0, cell.y))
    .mul(step(0, wall.y));
  const house = paint.dot(vec3(91, 57, 23));
  const p = floor(cell).add(house);
  const initial = fract(vec3(p.x, p.y, p.x).mul(0.1031));
  const q = initial.add(initial.dot(initial.yzx.add(33.33)));
  const random = fract(q.x.add(q.y).mul(q.z));
  const lit = mix(step(random, 0.2), float(0.2), smoothstep(0.5, 1.5, max(width.x, width.y)));
  material.colorNode = mix(pow(paint, vec3(2.2)), vec3(0.035, 0.037, 0.04), glass.mul(0.8));
  material.emissiveNode = vec3(1, 0.68, 0.36)
    .mul(glass)
    .mul(lit)
    .mul(reference("value", "float", night))
    .mul(0.14);
  return material;
}
