import { abs, float, fract, mix, select, sign, sin, smoothstep, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

interface NormalInput {
  q: Vector2;
  slope: Vector2;
  shutterPoint: Vector2;
  cell: Vector4;
  opening: Vector4;
  pixel: Vector2;
  seed: Scalar;
  sash: Scalar;
  style: Scalar;
  visible: Node<"bool">;
  reveal: Node<"bool">;
}

function hash11(value: Scalar) {
  const p = fract(value.mul(0.1031));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
}

/** Pane wobble, frame bevels, recess faces and roller slat curvature. */
export function openingNormal(input: NormalInput) {
  const { q, slope, shutterPoint, cell, opening, pixel, seed, sash, style, visible, reveal } = input;
  const type = opening.w;
  const pane = sign(q.x);
  const a = hash11(seed.mul(11).add(pane.mul(3.7)));
  const b = hash11(seed.mul(13).add(pane.mul(5.1)));
  const wobble = select(type.lessThan(3).or(type.equal(11)), float(0.035), float(0.014));
  const glass = vec3(
    a
      .sub(0.5)
      .mul(wobble)
      .mul(2)
      .add(sin(q.y.mul(5).add(a.mul(9))).mul(0.006)),
    b
      .sub(0.5)
      .mul(wobble)
      .mul(2)
      .add(sin(q.x.mul(6).add(b.mul(9))).mul(0.006)),
    1,
  ).normalize();
  const ex = cell.z.mul(0.5).sub(abs(q.x));
  const ey = q.y.min(cell.w.sub(q.y));
  const bevel = select(
    ex.lessThan(ey),
    vec2(sign(q.x), 0),
    vec2(0, select(q.y.lessThan(cell.w.mul(0.5)), float(-1), float(1))),
  );
  const frame = vec3(bevel.mul(0.6), 1).normalize();
  const period = select(
    type.equal(4).or(type.equal(5)),
    float(0.085),
    select(style.equal(3), float(0.032), float(0.05)),
  );
  const fine = smoothstep(0.25, 0.8, pixel.y.div(period)).oneMinus();
  const bulge = fract(shutterPoint.y.div(period)).sub(0.5).mul(2);
  const shutter = vec3(0, bulge.mul(0.55).mul(fine), 1).normalize();
  const side = abs(slope.x).greaterThan(abs(slope.y));
  const recess = select(side, vec3(sign(slope.x).negate(), 0, 0.05), vec3(0, sign(slope.y).negate(), 0.05)).normalize();
  const paneNormal = mix(glass, frame, sash).normalize();
  const result = select(reveal, recess, select(visible, paneNormal, shutter));
  return result.mul(0.5).add(0.5);
}
