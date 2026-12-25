import {
  abs,
  clamp,
  fract,
  fwidth,
  length,
  max,
  mix,
  positionView,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";

import { joint, type SurfaceNodes } from "./node-base";

function tactileColor(nodes: SurfaceNodes, grit: SurfaceNodes["mid"]["r"], soft: SurfaceNodes["mid"]["r"]) {
  const { ground, data, mid } = nodes;
  const pad = fract(ground.mul(20)).sub(0.5);
  const distance = data.w.lessThan(5.5).select(length(pad), abs(pad.y));
  const detail = smoothstep(0.008, 0.032, max(fwidth(ground.x), soft)).oneMinus();
  const ridge = smoothstep(0.18, 0.33, distance).oneMinus().mul(detail);
  const seam = max(joint(ground.x.mul(5), 0.012), joint(ground.y.mul(5), 0.012));
  return vec3(0.19, 0.185, 0.17)
    .mul(grit.mul(0.36).add(mid.r.mul(0.24)).add(0.72))
    .mul(
      seam
        .mul(-0.46)
        .add(ridge.mul(0.25))
        .sub(detail.mul(0.28).mul(smoothstep(0, 0.1, abs(distance.sub(0.32))).oneMinus()))
        .add(1),
    );
}

function paintColor(tint: SurfaceNodes["mid"]["r"]) {
  return tint
    .lessThan(1)
    .select(
      vec3(0.62, 0.615, 0.59),
      tint
        .lessThan(2.5)
        .select(vec3(0.62, 0.36, 0.035), tint.lessThan(3.5).select(vec3(0.03, 0.13, 0.42), vec3(0.42, 0.05, 0.035))),
    );
}

function marking(nodes: SurfaceNodes) {
  const { plan, textures, data, ground, mid } = nodes;
  let { color, alpha, roughness, slope } = nodes;
  const grit = texture(textures.noise, plan.div(1.3)).b;
  const crumb = texture(textures.noise, plan.yx.div(0.31)).g;
  const lane = abs(fract(data.y).sub(0.5));
  const wheel = smoothstep(0.05, 0.15, abs(lane.sub(0.225)))
    .oneMinus()
    .mul(data.z);
  const wear = wheel.mul(0.13).add(mid.r.sub(0.45).mul(0.26)).add(nodes.wide.g.sub(0.5).mul(0.12)).add(0.16);
  const sign = data.w.greaterThan(7.5);
  const tint = sign.select(data.w.sub(8), data.w);
  const paint = paintColor(tint);
  const shape = texture(textures.symbols, ground).r;
  const edge = data.x.sub(abs(ground.y));
  const soft = fwidth(ground.y).add(0.002);
  const painted = abs(data.w.sub(1)).greaterThan(0.5);
  const cover = smoothstep(wear.sub(0.07), wear.add(0.13), grit.mul(0.55).add(crumb.mul(0.45))).mul(
    sign.select(
      smoothstep(0.35, 0.65, shape.sub(crumb.mul(0.08))),
      smoothstep(soft.negate(), soft, edge.sub(crumb.mul(0.012))),
    ),
  );
  const relief = clamp(color.dot(vec3(2.6)), 0.7, 1.15);
  const patchEdge = edge.min(data.y.sub(abs(ground.x))).sub(grit.sub(0.5).mul(0.02));
  const seal = smoothstep(0.035, soft.add(0.05), patchEdge)
    .oneMinus()
    .mul(smoothstep(0.3, 0.45, grit.add(data.z.mul(0.2))));
  const patch = mix(color.mul(mix(0.42, 0.85, data.z)).mul(mix(0.85, 1.15, mid.g)), vec3(0.018), seal.mul(0.85));
  const tactile = data.w.greaterThan(4.5).and(data.w.lessThan(6.5));
  color = tactile.select(
    tactileColor(nodes, grit, soft),
    painted.select(
      paint
        .mul(relief)
        .mul(mix(0.82, 1, grit))
        .mul(wheel.mul(-0.14).add(1)),
      patch,
    ),
  );
  alpha = tactile.select(
    1,
    painted.select(cover.mul(0.95), smoothstep(soft.negate(), soft, patchEdge).mul(mix(0.86, 0.95, seal))),
  );
  roughness = tactile.select(0.87, painted.select(0.72, mix(0.9, 0.82, seal)));
  slope = slope.mul(tactile.select(0.3, painted.select(0.7, 1)));

  return { ...nodes, color, alpha, roughness, slope };
}

export function applyDecals(nodes: SurfaceNodes) {
  const { layer, photo, plan, albedo, mid } = nodes;
  let { color, alpha, roughness, slope } = nodes;
  if (layer === "apron") {
    const frame = uniform(photo.frame.value).onRenderUpdate(() => photo.frame.value);
    const seen = plan.sub(frame.xy).div(frame.zw);
    const photograph = texture(photo.map.value, vec2(seen.x, seen.y.oneMinus()))
      .onRenderUpdate(() => photo.map.value)
      .rgb.mul(0.62);
    const near = smoothstep(20, 160, length(positionView)).oneMinus();
    color = mix(vec3(color.dot(vec3(0.333))), color, 0.5)
      .mul(mix(0.65, 1.1, nodes.wide.g))
      .mul(mix(0.75, 1.15, mid.r));
    color = mix(photograph, color, near.mul(0.75));
    slope = slope.mul(near).mul(0.6);
    roughness = roughness.mul(0).add(0.95);
  } else if (layer === "marking") {
    return marking(nodes);
  } else if (layer === "cover") {
    alpha = albedo.a;
    color = color.mul(mix(0.8, 1.15, mid.r));
  }
  return { ...nodes, color, alpha, roughness, slope };
}
