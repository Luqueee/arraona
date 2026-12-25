import { abs, clamp, float, floor, fract, max, mix, select, smoothstep, step, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

interface SashInput {
  q: Vector2;
  pixel: Vector2;
  cell: Vector4;
  opening: Vector4;
  seed: Scalar;
  amount: Scalar;
}

function stripe(x: Scalar, center: Scalar, half: Scalar, width: Scalar) {
  return clamp(
    half
      .sub(abs(x.sub(center)))
      .div(width)
      .add(0.5),
    0,
    1,
  ).mul(float(1).min(half.mul(2).div(width)));
}

function frame(q: Vector2, size: Vector2, bar: Scalar, pixel: Vector2) {
  const edge = size.x
    .mul(0.5)
    .sub(abs(q.x))
    .min(q.y.min(size.y.sub(q.y)));
  return clamp(bar.sub(edge).div(pixel.x.max(pixel.y)).add(0.5), 0, 1);
}

function groove(x: Scalar, period: Scalar, width: number, pixel: Scalar) {
  const f = pixel.div(period);
  const d = abs(fract(x.div(period)).sub(0.5));
  const g = clamp(
    float(width * 0.5)
      .div(period)
      .sub(float(0.5).sub(d))
      .div(f.max(0.0001))
      .add(0.5),
    0,
    1,
  );
  return mix(g, float(width).div(period), smoothstep(0.35, 1, f));
}

function hash11(value: Scalar) {
  const p = fract(value.mul(0.1031));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
}

function paired(input: SashInput) {
  const { q, pixel, cell, opening } = input;
  const hw = cell.z.mul(0.5);
  const type = opening.w;
  const solid = select(type.equal(2), float(0.52), float(0));
  const mask = frame(vec2(abs(q.x).sub(hw.mul(0.5)), q.y), vec2(hw, cell.w), float(0.062), pixel);
  const cross = select(type.equal(2), solid.add(cell.w.sub(solid).mul(0.72)), cell.w.mul(0.68));
  return mask.max(stripe(q.y, cross, float(0.016), pixel.y)).max(step(q.y, solid).mul(step(1.5, type)));
}

function multileaf(input: SashInput) {
  const { q, pixel, cell, opening, seed, amount } = input;
  const type = opening.w;
  const shop = type.equal(4);
  const leaves = max(
    select(shop, float(1), float(2)),
    floor(cell.z.div(select(shop, float(1.45), float(1.15))).add(0.5)),
  );
  const w = cell.z.div(leaves);
  const k = floor(q.x.add(cell.z.mul(0.5)).div(w));
  const x = q.x.add(cell.z.mul(0.5)).sub(k.add(0.5).mul(w));
  const bar = select(shop, float(0.04), select(type.equal(3), float(0.05), float(0.035)));
  const outline = frame(vec2(x, q.y), vec2(w, cell.w), bar, pixel);
  const door = floor(hash11(seed.add(0.77)).mul(leaves));
  const kick = select(k.equal(door), float(0.06), step(0.45, amount).mul(0.38).add(0.12));
  const transom = stripe(q.y, cell.w.sub(0.3).min(2.25), float(0.025), pixel.y);
  const handle = stripe(x, w.mul(0.36), float(0.016), pixel.x)
    .mul(step(0.7, q.y))
    .mul(step(q.y, 1.5))
    .mul(select(k.equal(door), float(1), float(0)));
  const shopMask = outline
    .max(transom)
    .max(clamp(kick.sub(q.y).div(pixel.y).add(0.5), 0, 1))
    .max(handle);
  return select(shop, shopMask, outline);
}

function other(input: SashInput) {
  const { q, pixel, cell, opening } = input;
  const hw = cell.z.mul(0.5);
  const type = opening.w;
  const fan = cell.w.mul(0.8).min(2.2);
  const top = q.y.greaterThan(fan);
  const doorQ = select(top, vec2(q.x, q.y.sub(fan)), vec2(abs(q.x).sub(hw.mul(0.5)), q.y));
  const door = frame(doorQ, vec2(select(top, cell.z, hw), select(top, cell.w.sub(fan), fan)), float(0.055), pixel);
  const doorDetail = select(
    type.equal(6),
    groove(q.x.add(0.045), float(0.09), 0.012, pixel.x),
    stripe(abs(q.x), float(0.09), float(0.014), pixel.x).mul(step(0.6, q.y)).mul(step(q.y, 1.7)),
  );
  const doorMask = door.max(doorDetail).max(select(type.equal(6).and(top.not()), float(1), float(0)));
  const grid = cell.z.div(floor(cell.z.div(0.45)).max(2));
  const factory = groove(q.x.add(hw), grid, 0.035, pixel.x).max(groove(q.y, float(0.42), 0.035, pixel.y));
  return select(type.equal(6).or(type.equal(12)), doorMask, factory);
}

/** Filtered frames, mullions and shop-door fittings for each opening style. */
export function sashMask(input: SashInput) {
  const type = input.opening.w;
  return select(
    type.equal(1).or(type.equal(2)),
    paired(input),
    select(type.equal(3).or(type.equal(4)).or(type.equal(8)), multileaf(input), other(input)),
  );
}
