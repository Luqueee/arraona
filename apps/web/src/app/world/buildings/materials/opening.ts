import {
  abs,
  cameraPosition,
  clamp,
  float,
  floor,
  fract,
  fwidth,
  mix,
  normalWorld,
  positionWorld,
  select,
  smoothstep,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

import type { BuildingTextures } from "../textures";
import { interior } from "./interior";
import { farGlazing, windowLighting } from "./opening-far";
import { openingNormal } from "./opening-normal";
import { sashMask } from "./sash";
import { specialSurface } from "./special";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

interface OpeningInputs {
  p: Vector2;
  cellId: Vector2;
  cell: Vector4;
  opening: Vector4;
  misc: Vector4;
  frame: Vector4;
  trim: Vector4;
  shutter: Vector4;
  night: Scalar;
  textures: BuildingTextures;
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

function arch(x: Scalar, cell: Vector4, opening: Vector4) {
  const r = clamp(x.div(cell.z.mul(0.5)), -1, 1);
  return cell.w.sub(opening.z.mul(0.001).mul(float(1).sub(float(1).sub(r.mul(r)).sqrt())));
}

function shutterDrop(
  type: Scalar,
  shutter: Scalar,
  x: Scalar,
  random: { shut: Node<"bool">; down: Scalar; amount: Scalar },
) {
  const { shut, down, amount } = random;
  const blindClosed = select(amount.lessThan(0.45), float(1), amount.mul(0.6).add(0.25));
  const blindOpen = select(amount.lessThan(0.4), float(0), amount.mul(0.32).add(0.08));
  const roller = select(shut, blindClosed, blindOpen);
  const awning = select(shut, amount.mul(0.2).add(0.75), amount.mul(0.25).add(0.12));
  const leaf = select(shut.or(down.greaterThan(0.86).and(x.mul(amount.sub(0.5)).greaterThan(0))), float(1), float(0));
  const ordinary = select(
    shutter.equal(1),
    roller,
    select(shutter.equal(3), awning, select(shutter.equal(2).and(type.lessThan(4)), leaf, float(0))),
  );
  return select(
    type.equal(5),
    float(1),
    select(type.equal(4).or(type.equal(12)), select(shut.and(type.equal(4)), float(1), float(0)), ordinary),
  );
}

function traceRecess(input: OpeningInputs, style: Scalar, drop: Scalar) {
  const { p, cell, opening } = input;
  const type = opening.w;
  const normal = normalWorld.normalize();
  const tangent = vec3(normal.z, 0, normal.x.negate());
  const ray = positionWorld.sub(cameraPosition);
  const slope = clamp(vec2(ray.dot(tangent), ray.y).div(ray.dot(normal).negate().max(0.001)), -40, 40);
  const depth = opening.y.mul(0.001);
  const covered = style.equal(1).or(style.equal(2)).or(style.equal(3));
  const shutterDepth = select(
    drop.greaterThan(0).and(covered).and(type.lessThan(4)),
    float(0.05),
    select(drop.greaterThan(0).and(type.notEqual(6)), depth.mul(0.45), depth),
  );
  const shutterPoint = p.add(slope.mul(shutterDepth));
  const hw = cell.z.mul(0.5);
  const isShutter = drop
    .greaterThan(0)
    .and(abs(shutterPoint.x).lessThan(hw))
    .and(shutterPoint.y.greaterThan(cell.w.mul(drop.oneMinus())))
    .and(shutterPoint.y.lessThan(arch(shutterPoint.x, cell, opening)));
  const q = p.add(slope.mul(depth));
  const reveal = abs(q.x)
    .greaterThan(hw)
    .or(q.y.lessThan(0))
    .or(q.y.greaterThan(arch(q.x, cell, opening)));
  const hit = select(isShutter, shutterPoint, q);
  const hitDepth = select(isShutter, shutterDepth, depth);
  return { q, hw, covered, isShutter, reveal, shutterPoint, hit, hitDepth, slope };
}

function shutterSlats(type: Scalar, style: Scalar, pixel: Vector2, shutterPoint: Vector2) {
  const period = select(
    type.equal(4).or(type.equal(5)),
    float(0.085),
    select(style.equal(3), float(0.032), float(0.05)),
  );
  const fine = smoothstep(0.25, 0.8, pixel.y.div(period)).oneMinus();
  const slat = float(1).sub(mix(float(0.12), smoothstep(0.86, 1, fract(shutterPoint.y.div(period))), fine).mul(0.55));
  return slat;
}

interface OpeningOptions {
  color: Node<"vec3">;
  sash: Scalar;
  seed: Scalar;
  visible: Node<"bool">;
  shop: Node<"bool">;
  pixel: Vector2;
  style: Scalar;
}

function makeOpeningNormal(input: OpeningInputs, trace: ReturnType<typeof traceRecess>, options: OpeningOptions) {
  const { cell, opening } = input;
  const { q, slope, shutterPoint, reveal } = trace;
  const { pixel, seed, sash, style, visible } = options;
  const normalColor = openingNormal({
    q,
    slope,
    shutterPoint,
    cell,
    opening,
    pixel,
    seed,
    sash,
    style,
    visible,
    reveal,
  });
  return normalColor;
}

function finishOpening(input: OpeningInputs, trace: ReturnType<typeof traceRecess>, options: OpeningOptions) {
  const { p, cellId, cell, opening, misc, frame, trim, night, textures } = input;
  const { q, slope, hit, hitDepth, isShutter, reveal } = trace;
  const { color, sash, seed, visible, shop } = options;
  const lampSeed = hash31(vec3(floor(cellId.x.mul(0.5)), cellId.y, misc.w.mul(0.37)))
    .mul(91)
    .add(1);
  const room = interior({ point: p, slope, depth: opening.y.mul(0.001), seed, lampSeed, cell, opening, misc, night });
  const lod = smoothstep(60, 85, positionWorld.sub(cameraPosition).length());
  const special = specialSurface({ q, cell, opening, seed, frame, trim, night, textures });
  const specialVisible = special.enabled.and(reveal.not());
  const nearColor = select(
    specialVisible,
    special.color,
    select(visible, mix(room.color, frame.rgb.pow(2.2), sash), color),
  );
  const roomEmission = select(
    specialVisible,
    special.emission,
    room.emission.mul(sash.oneMinus()).mul(select(visible, float(1), float(0))),
  );
  const lighting = windowLighting(cellId, misc, { sash, visible, shop, isShutter, reveal, night });
  const normalColor = makeOpeningNormal(input, trace, options);
  return {
    color: mix(nearColor, color, lod),
    hit,
    hitDepth,
    roomEmission,
    normalColor: mix(normalColor, vec3(0.5, 0.5, 1), lod),
    metalness: mix(select(specialVisible, special.metalness, float(0)), float(0), lod),
    glass: select(visible, sash.oneMinus(), float(0)),
    lod,
    ...lighting,
    roughness: mix(
      select(specialVisible, special.roughness, select(visible, mix(float(0.06), float(0.5), sash), float(0.85))),
      lighting.roughness,
      lod,
    ),
  };
}

/** Evaluates shutter and recessed glazing along the view ray. */
export function openingSurface(input: OpeningInputs) {
  const { p, cellId, cell, opening, misc, frame, shutter } = input;
  const seed = hash31(vec3(cellId, misc.w.mul(0.37)))
    .mul(91)
    .add(1);
  const down = hash11(seed.mul(1.7).add(0.31));
  const amount = hash11(seed.mul(2.9).add(4.1));
  const shut = down.lessThan(frame.a);
  const type = opening.w;
  const style = floor(shutter.a.mul(255).add(0.5));
  const nearDrop = shutterDrop(type, style, p.x, { shut, down, amount });
  const farDrop = select(type.equal(6).or(type.equal(7)).or(type.equal(10)), float(1), nearDrop);
  const drop = mix(nearDrop, farDrop, smoothstep(60, 85, positionWorld.sub(cameraPosition).length()));
  const trace = traceRecess(input, style, drop);
  const { q, covered, isShutter, reveal, shutterPoint } = trace;
  const pixel = fwidth(p).max(0.0001);
  const sash = sashMask({ q, pixel, cell, opening, seed, amount });
  const { shop, glazing } = farGlazing(type, seed, frame, sash);
  const coverColor = select(
    type.equal(10),
    vec3(0.09, 0.065, 0.045),
    select(
      covered.and(type.notEqual(4)).and(type.notEqual(5)).and(type.notEqual(6)).and(type.notEqual(7)),
      shutter.rgb.pow(2.2).mul(select(style.equal(2), float(0.8), float(0.9))),
      frame.rgb.pow(2.2).mul(0.82),
    ),
  );
  const slat = shutterSlats(type, style, pixel, shutterPoint);
  const color = select(
    isShutter,
    coverColor.mul(slat),
    select(reveal, frame.rgb.pow(2.2).mul(select(q.y.lessThan(0), float(0.66), float(0.92))), glazing),
  );
  const visible = isShutter.or(reveal).not();
  return finishOpening(input, trace, { color, sash, seed, visible, shop, pixel, style });
}
