import { abs, clamp, float, floor, fract, fwidth, mix, select, smoothstep, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;

function hash11(value: Scalar) {
  const p = fract(value.mul(0.1031));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
}

function hash31(value: Node<"vec3">) {
  const p = fract(value.mul(0.1031));
  const q = p.add(p.dot(p.zyx.add(31.32)));
  return fract(q.x.add(q.y).mul(q.z));
}

function groove(x: Scalar, period: number, width: number, pixel: Scalar) {
  const a = x.div(period);
  const f = pixel.div(period);
  const d = abs(fract(a).sub(0.5));
  const g = clamp(
    float((0.5 * width) / period)
      .sub(float(0.5).sub(d))
      .div(f.max(0.0001))
      .add(0.5),
    0,
    1,
  );
  return mix(g, float(width / period), smoothstep(0.35, 1, f));
}

/** Filtered ashlar courses and prefabricated panel seams. */
export function masonryFactor(m: Vector2, layer: Scalar, seed: Scalar) {
  const pixel = fwidth(m).max(0.0001);
  const course = floor(m.y.div(0.42));
  const shift = hash11(course.add(seed)).mul(0.9);
  const joint = groove(m.y, 0.42, 0.014, pixel.y).max(groove(m.x.add(shift), 0.92, 0.012, pixel.x));
  const block = hash31(vec3(floor(m.x.add(shift).div(0.92)), course, seed));
  const ashlar = float(1)
    .sub(joint.mul(0.45))
    .mul(mix(float(0.86), float(1.1), block));
  const seam = groove(m.x, 3, 0.025, pixel.x).max(groove(m.y, 2.4, 0.018, pixel.y));
  const panel = hash31(vec3(floor(m.x.div(3)), floor(m.y.div(2.4)), seed));
  const panels = mix(float(0.95), float(1.05), panel).mul(float(1).sub(seam.mul(0.32)));
  return select(layer.equal(4), ashlar, select(layer.equal(8), panels, float(1)));
}
