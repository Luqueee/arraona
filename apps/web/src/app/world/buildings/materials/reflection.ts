import {
  abs,
  cameraPosition,
  float,
  floor,
  fract,
  mix,
  normalWorld,
  positionWorld,
  reflect,
  smoothstep,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

function hash11(value: Scalar) {
  const p = fract(value.mul(0.1031));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
}

/** Street-canyon reflection seen in a glazed opening. */
export function facadeReflection(
  glass: Scalar,
  roughness: Scalar,
  night: Scalar,
  info: { panel: Vector2; misc: Vector4 },
) {
  const normal = normalWorld.normalize();
  const mirrored = reflect(positionWorld.sub(cameraPosition).normalize(), normal);
  const away = mirrored.dot(normal).max(0.05);
  const opposite = positionWorld.add(mirrored.mul(float(11).div(away)));
  const tangent = vec3(normal.z, 0, normal.x.negate());
  const o = vec2(opposite.dot(tangent), opposite.y);
  const house = hash11(floor(o.x.div(7)).add(17));
  const w = abs(fract(o.div(vec2(2.6, 3.4))).sub(0.5));
  const window = smoothstep(0.23, 0.27, w.x)
    .oneMinus()
    .mul(smoothstep(0.32, 0.36, w.y).oneMinus());
  const hole = mix(float(0.33), window, smoothstep(0.3, 0.7, away));
  const tint = mix(vec3(1.12, 1.02, 0.88), vec3(0.78, 0.73, 0.68), house).mul(float(1).sub(hole.mul(0.8)));
  const roofline = positionWorld.y.sub(info.panel.y).add(info.misc.x.mul(0.01).sub(300)).add(8).add(house.mul(5));
  const amount = glass
    .mul(float(1).sub(roughness.mul(night)))
    .mul(away.mul(0.46).add(0.48))
    .mul(smoothstep(roofline.sub(0.4), roofline.add(0.4), opposite.y).oneMinus());
  return { tint, amount };
}
