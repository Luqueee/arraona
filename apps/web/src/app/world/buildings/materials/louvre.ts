import { abs, clamp, float, floor, fract, fwidth, mix, select, smoothstep, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

interface LouvreInput {
  p: Vector2;
  cellId: Vector2;
  cell: Vector4;
  misc: Vector4;
  shutter: Vector4;
  frame: Vector4;
}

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

/** Filtered louvred leaves folded out against the plaster. */
export function wallLouvre(input: LouvreInput) {
  const { p, cellId, cell, misc, shutter, frame } = input;
  const seed = hash31(vec3(cellId, misc.w.mul(0.37)))
    .mul(91)
    .add(1);
  const down = hash11(seed.mul(1.7).add(0.31));
  const amount = hash11(seed.mul(2.9).add(4.1));
  const pixel = fwidth(p).max(0.0001);
  const hw = cell.z.mul(0.5);
  const l = vec2(abs(p.x).sub(hw.mul(1.5)).sub(0.02), p.y.sub(cell.w.mul(0.5)));
  const e = vec2(hw.mul(0.5).sub(0.02), cell.w.mul(0.5)).sub(abs(l));
  const here = down.lessThanEqual(0.86).or(p.x.mul(amount.sub(0.5)).lessThanEqual(0));
  const eligible = floor(shutter.a.mul(255).add(0.5))
    .equal(2)
    .and(down.greaterThanEqual(frame.a))
    .and(pixel.x.lessThan(0.5))
    .and(here);
  const mask = select(eligible, clamp(e.x.div(pixel.x).min(e.y.div(pixel.y)).add(0.5), 0, 1), float(0));
  const size = vec2(hw.sub(0.04), cell.w);
  const inner = size.mul(0.5).sub(abs(l));
  const edge = inner.x.min(inner.y);
  const mid = abs(l.y.add(size.y.mul(0.08)));
  const bar = clamp(float(0.045).sub(mid).div(pixel.y).add(0.5), 0, 1).mul(float(1).min(float(0.09).div(pixel.y)));
  const solid = clamp(float(0.065).sub(edge).div(pixel.y).add(0.5), 0, 1).max(bar);
  const fine = smoothstep(0.012, 0.045, pixel.y).oneMinus();
  const gap = mix(float(0.28), smoothstep(0.55, 1, fract(l.y.div(0.048))), fine);
  const color = shutter.rgb.pow(2.2).mul(mix(float(1).sub(gap.mul(0.62)), float(1), solid));
  const ao = select(eligible, float(1).sub(vec2(e.x.min(0), e.y.min(0)).length().mul(-24).exp().mul(0.45)), float(1));
  return { mask, color, ao };
}
