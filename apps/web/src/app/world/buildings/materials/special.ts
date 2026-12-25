import { abs, clamp, float, floor, fract, fwidth, mix, select, smoothstep, step, texture, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

import type { BuildingTextures } from "../textures";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

interface SurfaceInput {
  q: Vector2;
  cell: Vector4;
  opening: Vector4;
  seed: Scalar;
  frame: Vector4;
  trim: Vector4;
  night: Scalar;
  textures: BuildingTextures;
}

function hash31(value: Node<"vec3">) {
  const p = fract(value.mul(0.1031));
  const q = p.add(p.dot(p.zyx.add(31.32)));
  return fract(q.x.add(q.y).mul(q.z));
}

function groove(x: Scalar, period: number, width: number, pixel: Scalar) {
  const f = pixel.div(period);
  const d = abs(fract(x.div(period)).sub(0.5));
  const g = clamp(
    float((width * 0.5) / period)
      .sub(float(0.5).sub(d))
      .div(f.max(0.0001))
      .add(0.5),
    0,
    1,
  );
  return mix(g, float(width / period), smoothstep(0.35, 1, f));
}

function stained(input: SurfaceInput) {
  const { q, cell, opening, seed, trim, night } = input;
  const pixel = fwidth(q).max(0.0001);
  const hw = cell.z.mul(0.5);
  const r = vec2(q.x.add(q.y), q.x.sub(q.y)).div(0.22);
  const id = floor(r);
  const f = abs(fract(r).sub(0.5));
  const lead = clamp(f.x.max(f.y).sub(0.44).mul(0.22).div(pixel.x).add(0.5), 0, 1);
  const hue = hash31(vec3(id, seed));
  let glass = mix(vec3(0.05, 0.09, 0.2), vec3(0.22, 0.05, 0.04), step(0.6, hue));
  glass = mix(glass, vec3(0.2, 0.16, 0.05), step(0.82, hue));
  const edge = hw.sub(abs(q.x)).min(cell.w.sub(q.y));
  const tracery = clamp(float(0.09).sub(edge).div(pixel.x).add(0.5), 0, 1).max(
    clamp(float(0.06).sub(abs(q.x)).div(pixel.x).add(0.5), 0, 1).mul(step(q.y, cell.w.sub(opening.z.mul(0.0009)))),
  );
  const far = smoothstep(0.05, 0.2, pixel.x);
  const color = mix(
    mix(glass.mul(float(1).sub(lead.mul(0.8))), vec3(0.07, 0.07, 0.09), far).mul(0.7),
    trim.rgb.pow(2.2).mul(0.8),
    tracery,
  );
  return { color, emission: glass.mul(night).mul(0.35).mul(lead.oneMinus()).mul(tracery.oneMinus()) };
}

function panelDoor(input: SurfaceInput) {
  const { q, cell, seed, frame, textures } = input;
  const pixel = fwidth(q).max(0.0001);
  const hw = cell.z.mul(0.5);
  const fan = cell.w.mul(0.8).min(2.2);
  const x = abs(q.x).sub(hw.mul(0.5));
  const lower = q.y.lessThan(0.85);
  const lo = select(lower, float(0.14), float(0.95));
  const hi = select(lower, float(0.75), fan.sub(0.12));
  const edge = hw
    .mul(0.5)
    .sub(0.1)
    .sub(abs(x))
    .min(q.y.sub(lo).min(hi.sub(q.y)));
  const moulding = smoothstep(0, 0.012, edge).mul(smoothstep(0.028, 0.045, edge).oneMinus());
  const grain = texture(textures.color, q.mul(vec2(1.3, 0.12)).add(seed))
    .depth(float(1))
    .g.mul(2);
  const seam = clamp(float(0.004).sub(abs(q.x)).div(pixel.x).add(0.5), 0, 1).mul(
    float(1).min(float(0.008).div(pixel.x)),
  );
  const base = frame.rgb
    .pow(2.2)
    .mul(mix(float(0.78), float(1.08), grain))
    .mul(float(1).sub(moulding.mul(0.45)))
    .mul(float(1).sub(seam.mul(0.8)));
  const knob = smoothstep(0.022, 0.03, vec2(abs(q.x).sub(0.09), q.y.sub(1.05)).length()).oneMinus();
  return {
    color: mix(base, vec3(0.55, 0.4, 0.18), knob).mul(mix(float(0.6), float(1), smoothstep(0, 0.35, q.y))),
    knob,
  };
}

/** Decorative belfry, stained glass and ribbed doors. */
export function specialSurface(input: SurfaceInput) {
  const { q, opening, frame } = input;
  const type = opening.w;
  const pixel = fwidth(q).max(0.0001);
  const ribs = groove(q.y, 0.52, 0.016, pixel.y);
  const fine = groove(q.y, 0.13, 0.008, pixel.y);
  const door = frame.rgb
    .pow(2.2)
    .mul(float(1).sub(ribs.mul(0.6)))
    .mul(float(1).sub(fine.mul(0.3)))
    .mul(mix(float(0.62), float(1), smoothstep(0, 0.6, q.y)));
  const gap = smoothstep(0.5, 0.62, fract(q.y.div(0.34)));
  const belfry = vec3(0.17, 0.12, 0.08).mul(float(1).sub(gap.mul(0.9)));
  const glass = stained(input);
  const panel = panelDoor(input);
  const panelVisible = type.equal(6).and(q.y.lessThan(input.cell.w.mul(0.8).min(2.2)));
  return {
    enabled: panelVisible.or(type.equal(7)).or(type.equal(9)).or(type.equal(10)),
    color: select(panelVisible, panel.color, select(type.equal(7), door, select(type.equal(9), glass.color, belfry))),
    emission: select(type.equal(9), glass.emission, vec3(0)),
    roughness: select(
      panelVisible,
      mix(float(0.48), float(0.3), panel.knob),
      select(type.equal(7), float(0.5), select(type.equal(9), float(0.16), float(0.9))),
    ),
    metalness: select(panelVisible, panel.knob, float(0)),
  };
}
