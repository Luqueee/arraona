import { DoubleSide } from "three";
import {
  abs,
  atan,
  attribute,
  cross,
  dFdx,
  dFdy,
  float,
  floor,
  fract,
  length,
  log2,
  max,
  min,
  positionView,
  positionViewDirection,
  select,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { ATLAS, type Surfaces } from "../textures";
import { ThinMaterial } from "./thin-material";

function billboardSurface(cards: Surfaces) {
  const state = attribute("iState", "vec3");
  const plane = floor(uv().x.mul(0.5).add(0.01));
  const cell = state.z.add(plane.mod(2));
  const origin = vec2(cell.mod(ATLAS.columns), floor(cell.div(ATLAS.columns)));
  const corner = vec2(uv().x.sub(plane.mul(2)), float(1).sub(uv().y));
  const atlas = origin.add(corner).div(vec2(ATLAS.columns, ATLAS.rows));
  const dx = dFdx(atlas).mul(vec2(2048, 1024));
  const dy = dFdy(atlas).mul(vec2(2048, 1024));
  const level = log2(max(dx.dot(dx), dy.dot(dy)))
    .mul(0.5)
    .max(0);
  const out = corner.sub(0.5);
  const turn = abs(atan(out.y, out.x)).mul(1 / Math.PI);
  const swept = vec2(
    float(0.5).add(min(length(out), 0.49).mul(select(out.y.greaterThan(0), float(1), float(-1)))),
    abs(fract(turn.mul(2)).mul(2).sub(1))
      .mul(0.3)
      .add(0.2),
  );
  const top = plane.greaterThan(1.5);
  const topUv = origin.add(swept).div(vec2(ATLAS.columns, ATLAS.rows));
  const texel = select(
    top,
    texture(cards.color, topUv).depth(float(0)).level(level),
    texture(cards.color, atlas).depth(float(0)),
  );
  return { texel, atlas, out, top, corner, level };
}

/** Crossed cards use their side image to paint the horizontal crown as well. */
export function createBillboardNodeMaterial(cards: Surfaces, fade: Node<"float">, noise: Node<"float">) {
  const { texel, atlas, out, top, corner, level } = billboardSurface(cards);
  const tint = attribute("iTint", "vec3");
  const qx = dFdx(positionView);
  const qy = dFdy(positionView);
  const ux = dFdx(corner);
  const uy = dFdy(corner);
  const orientation = ux.x.mul(uy.y).sub(ux.y.mul(uy.x)).sign();
  const right = qx.mul(uy.y).sub(qy.mul(ux.y)).mul(orientation).normalize();
  const up = qy.mul(ux.x).sub(qx.mul(uy.x)).mul(orientation.negate()).normalize();
  const facing = cross(right, up).normalize();
  const side = facing.dot(positionViewDirection);
  const edge = select(top, smoothstep(0.35, 0.7, abs(side)), smoothstep(0.12, 0.5, abs(side)));
  const stored = select(
    top,
    vec3(out.x.mul(2), out.y.mul(-2), 0.8).normalize(),
    texture(cards.normal, atlas).depth(float(0)).xyz.mul(2).sub(1),
  );
  const material = new ThinMaterial({ side: DoubleSide, roughness: 0.75, alphaTest: 0.4 });
  material.colorNode = texel.rgb.mul(tint);
  material.transmitted = texel.rgb.mul(tint).mul(vec3(0.5, 0.52, 0.25));
  const cutout = texel.a.mul(level.mul(0.25).add(1));
  material.opacityNode = select(noise.lessThan(edge), cutout, float(0)).mul(fade);
  material.maskShadowNode = cutout.greaterThanEqual(0.4).and(fade.greaterThan(0));
  material.normalNode = right
    .mul(stored.x)
    .add(up.mul(stored.y))
    .add(facing.mul(stored.z).mul(side.sign()))
    .normalize();
  return material;
}
