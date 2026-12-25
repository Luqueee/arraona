import { DoubleSide } from "three";
import {
  abs,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  dFdx,
  dFdy,
  faceDirection,
  float,
  floor,
  fwidth,
  log2,
  max,
  mix,
  normalView,
  normalViewGeometry,
  positionLocal,
  positionView,
  positionViewDirection,
  select,
  sin,
  smoothstep,
  specularColor,
  specularColorBlended,
  specularF90,
  texture,
  uniform,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { LEAF_LAYER, type Surfaces } from "../textures";
import type { PropUniforms } from "./shared";
import { surfaceNormal } from "./tangent-nodes";
import { ThinMaterial } from "./thin-material";

class TreeMaterial extends ThinMaterial {
  leaf!: Node<"bool">;

  override setupSpecular() {
    super.setupSpecular();
    const factor = select(this.leaf, float(0.6), float(1));
    specularColor.assign(specularColor.mul(factor));
    specularColorBlended.assign(specularColorBlended.mul(factor));
    specularF90.assign(select(this.leaf, float(0.12), float(1)));
  }
}

/** Wind follows each tree's phase, world position and scaled height. */
function wind(time: Node<"float">, state: Node<"vec3">, data: Node<"vec4">) {
  const p = attribute("position", "vec3");
  const instance = attribute("iTree", "vec3");
  const phase = state.y.mul(6.2832);
  const gust = sin(time.mul(0.37).sub(instance.x.mul(0.045)).add(instance.y.mul(0.03)))
    .mul(0.45)
    .add(0.55);
  const height = p.y.max(0).mul(instance.z);
  const sway = sin(time.mul(1.05).add(phase)).mul(0.5).add(0.5).mul(height.mul(height)).mul(0.0005);
  const bend = vec3(
    sin(time.mul(1.7).add(phase).add(p.x.mul(1.3))),
    sin(time.mul(2.1).add(phase).add(p.z.mul(1.7))).mul(0.5),
    time.mul(1.5).add(phase).add(p.y.mul(0.9)).cos(),
  )
    .mul(data.w.div(255))
    .mul(0.055);
  const flutter = sin(
    time
      .mul(vec3(5.3, 6.1, 4.7))
      .add(p.dot(vec3(7, 5, 9)))
      .add(vec3(0, 2.1, 4.2)),
  )
    .mul(data.z.div(255))
    .mul(0.016);
  const offset = vec3(sway.mul(0.8), 0, sway.mul(0.6)).add(bend).add(flutter).mul(gust);
  return positionLocal.add(offset);
}

function leafCoverage(alpha: Node<"float">) {
  const dx = dFdx(uv()).mul(1024);
  const dy = dFdy(uv()).mul(1024);
  const level = log2(max(dx.dot(dx), dy.dot(dy)))
    .mul(0.5)
    .max(0);
  const cover = alpha.mul(level.mul(0.05).add(1));
  const coverage = cover
    .sub(0.45)
    .div(max(fwidth(cover), 0.05))
    .add(0.5)
    .clamp(0, 1);
  const plane = cross(dFdx(positionView), dFdy(positionView)).normalize();
  const orthographic = cameraProjectionMatrix.mul(vec4(0, 0, 1, 0)).w.equal(0);
  const view = select(orthographic, vec3(0, 0, 1), positionViewDirection);
  const edge = smoothstep(0.24, 0.31, abs(plane.dot(view)));
  return coverage.mul(edge);
}

/** Tree cutouts, material response and lighting share the same graph in visible and shadow passes. */
export function createTreeNodeMaterial(trees: Surfaces, shared: PropUniforms, fade: Node<"float">) {
  const state = attribute("iState", "vec3");
  const tint = attribute("iTint", "vec3");
  const data = attribute("_data", "vec4");
  const layer = floor(data.x.add(0.5));
  const leaf = layer.greaterThanEqual(LEAF_LAYER);
  const texel = texture(trees.color, uv()).depth(layer);
  const relief = texture(trees.normal, uv()).depth(layer);
  const occlusion = data.y.div(255);
  const base = texel.rgb.mul(tint).mul(mix(float(1), occlusion, select(leaf, float(0.85), float(0.5))));
  const back = mix(base, vec3(base.dot(vec3(0.33))), float(0.12)).mul(1.07);
  const color = select(leaf.and(faceDirection.lessThan(0)), back, base);
  const material = new TreeMaterial({ side: DoubleSide, alphaTest: 0.15, alphaToCoverage: true });
  const time = uniform(0).onRenderUpdate(() => shared.uTime.value);
  const night = uniform(0).onRenderUpdate(() => shared.uNight.value);
  material.leaf = leaf;
  material.transmitted = select(
    leaf,
    color.mul(vec3(0.52, 0.56, 0.26)).mul(mix(float(0.65), float(1), occlusion)),
    vec3(0),
  );
  material.positionNode = wind(time, state, data);
  material.colorNode = color;
  const opacity = select(leaf, leafCoverage(texel.a), float(1)).mul(fade);
  material.opacityNode = opacity;
  material.maskShadowNode = opacity.greaterThanEqual(0.15);
  material.roughnessNode = select(leaf, float(0.7).sub(texel.g.mul(0.12)).clamp(0.58, 0.7), float(0.92));
  const strength = select(leaf, float(0.65), float(1.5));
  const mapped = relief.rgb.mul(2).sub(1);
  material.normalNode = surfaceNormal(positionView, normalViewGeometry, uv(), vec3(mapped.xy.mul(strength), mapped.z));
  const up = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
  const facing = normalView.dot(up.negate()).saturate().mul(0.6).add(0.4);
  const lampDetail = select(leaf, facing.mul(mix(float(0.55), float(1), occlusion)), float(0.65));
  const height = attribute("position", "vec3").y.mul(attribute("iTree", "vec3").z);
  const lamp = state.z.mul(float(1).sub(smoothstep(4, 16, height)));
  material.emissiveNode = color
    .mul(vec3(0.9, 0.52, 0.24))
    .mul(night)
    .mul(lamp.pow(3))
    .mul(lampDetail)
    .mul(1 / Math.PI);
  return material;
}
