import {
  abs,
  bitangentView,
  cameraViewMatrix,
  clamp,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  sin,
  smoothstep,
  tangentView,
  texture,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { joint, unitTone, type SurfaceNodes } from "./node-base";
function asphalt(nodes: SurfaceNodes) {
  const { data, wide, mid, fine, textures, ground, plan } = nodes;
  let { color, roughness, slope } = nodes;
  const lane = abs(fract(data.x).sub(0.5));
  const wheel = smoothstep(0.05, 0.15, abs(lane.sub(0.225)))
    .oneMinus()
    .mul(data.y);
  const aged = smoothstep(0.54, 0.68, wide.r.mul(0.6).add(mid.r.mul(0.4)).add(fine.b.sub(0.5).mul(0.12)));
  const p = ground.div(3);
  const rotated = vec2(p.x.mul(0.8).add(p.y.mul(0.6)), p.x.mul(-0.6).add(p.y.mul(0.8)));
  const cracks = texture(textures.cracks_c, rotated).rgb;
  const crackNormal = texture(textures.cracks_n, rotated);
  const n = crackNormal.rg.mul(2).sub(1);
  slope = mix(slope, vec2(n.x.mul(0.8).sub(n.y.mul(0.6)), n.x.mul(0.6).add(n.y.mul(0.8))), aged.mul(0.85));
  roughness = mix(roughness, crackNormal.b, aged.mul(0.85));
  const streaks = texture(textures.noise, plan.div(9)).r.mul(0.9).add(0.55);
  const tracks = wheel.mul(streaks);
  const drip = smoothstep(0, 0.11, lane)
    .oneMinus()
    .mul(data.y)
    .mul(smoothstep(0.4, 0.8, mid.r.add(fine.g.mul(0.3))));
  color = mix(color, cracks, aged.mul(0.85))
    .mul(mix(0.66, 1.32, wide.g))
    .mul(mix(0.8, 1.2, fine.r))
    .mul(tracks.mul(-0.3).sub(drip.mul(0.22)).add(1))
    .mul(mix(vec3(1), vec3(0.96, 0.95, 0.92), tracks.mul(0.45).add(drip.mul(0.3))));
  const exposed = smoothstep(0.12, 0.42, length(slope));
  roughness = clamp(
    roughness.mul(0.38).add(0.56).add(exposed.mul(0.06)).sub(tracks.mul(0.13)).sub(drip.mul(0.12)),
    0,
    1,
  );
  slope = slope.mul(tracks.mul(-0.42).add(1.22));

  return { ...nodes, color, roughness, slope };
}

function panot(nodes: SurfaceNodes) {
  const { wide, mid, fine, textures, ground, plan } = nodes;
  let { color, roughness, slope } = nodes;
  const seams = max(joint(ground.x.div(0.2), 0.012), joint(ground.y.div(0.2), 0.012));
  const tile = unitTone(textures.noise, floor(ground.div(0.2)), ground);
  const stain = smoothstep(0.62, 0.78, fine.r.mul(0.55).add(mid.g.mul(0.45)));
  color = color
    .mul(mix(0.84, 1.16, tile))
    .mul(mix(0.8, 1.16, mid.r))
    .mul(mix(0.88, 1.1, wide.g))
    .mul(smoothstep(0.74, 0.78, tile).mul(wide.r.greaterThanEqual(0.5).select(0.22, 0)).add(1))
    .mul(
      seams
        .mul(mix(0.1, 0.24, mid.g))
        .negate()
        .add(1),
    )
    .mul(mix(vec3(1), vec3(0.68, 0.66, 0.63), stain));
  const forecourt = plan.sub(vec2(235.27, -941.02));
  const red = abs(forecourt.dot(vec2(0.866, 0.5)))
    .lessThan(21)
    .and(abs(forecourt.dot(vec2(0.5, -0.866)).sub(3)).lessThan(5));
  const second = abs(plan.y.add(713))
    .lessThan(41)
    .and(abs(plan.x.add(741).sub(plan.y.add(713).mul(0.095))).lessThan(6));
  color = color.mul(red.select(vec3(1.33, 0.77, 0.63), vec3(1))).mul(second.select(vec3(1.31, 0.76, 0.58), vec3(1)));
  const cell = floor(plan.div(0.45));
  const random = fract(sin(vec2(cell.dot(vec2(127.1, 311.7)), cell.dot(vec2(269.5, 183.3)))).mul(43758.5453));
  const distance = length(plan.div(0.45).sub(cell).sub(0.2).sub(random.mul(0.6))).mul(0.45);
  const size = random.x.mul(0.014).add(0.008);
  const blur = fwidth(plan.x).add(fwidth(plan.y));
  const gum = smoothstep(size, size.add(0.004).add(blur), distance)
    .oneMinus()
    .mul(random.y.greaterThanEqual(0.62).select(1, 0))
    .mul(smoothstep(0.01, 0.03, blur).oneMinus());
  color = color.mul(gum.mul(-0.45).add(1));
  roughness = clamp(roughness.sub(stain.mul(0.12)).add(seams.mul(0.05)), 0, 1);

  return { ...nodes, color, roughness, slope };
}

function stone(nodes: SurfaceNodes) {
  const { wide, mid, fine, textures, ground, plan } = nodes;
  let { color, roughness, slope } = nodes;
  const grid = vec2(plan.x.sub(plan.y.mul(0.065)), plan.x.mul(0.065).add(plan.y));
  const passeig = plan.y
    .greaterThanEqual(5)
    .and(plan.y.lessThan(154))
    .and(grid.x.greaterThanEqual(143))
    .and(grid.x.lessThan(170));
  const footprint = fwidth(grid);
  const cell = grid.div(vec2(0.6, 0.4));
  const offset = fract(cell.add(0.5)).sub(0.5).mul(vec2(0.6, 0.4));
  const width = footprint.mul(0.5).add(0.006);
  const t = clamp(offset.div(width), -1, 1);
  const groove = t.mul(t).oneMinus().mul(width.reciprocal().mul(0.006));
  const seams = max(groove.x, groove.y);
  const slab = unitTone(textures.noise, floor(cell), grid);
  const detail = smoothstep(0.08, 0.4, max(footprint.x, footprint.y)).oneMinus();
  const paving = vec3(0.46, 0.455, 0.445)
    .mul(slab.sub(0.5).mul(0.22).mul(detail).add(1))
    .mul(mix(0.86, 1.12, fine.r))
    .mul(seams.mul(-0.5).add(1));
  const row = floor(ground.y.div(0.4));
  const unit = vec2(floor(ground.x.add(fract(row.add(1).div(2)).mul(0.6)).div(0.6)), row);
  const tone = unitTone(textures.noise, unit, ground.mul(0.4));
  const stain = smoothstep(0.62, 0.8, fine.r.mul(0.5).add(mid.g.mul(0.5)));
  const regular = color
    .mul(mix(0.78, 1.22, tone))
    .mul(mix(0.84, 1.12, mid.r))
    .mul(mix(0.9, 1.08, wide.g))
    .mul(mix(vec3(1), vec3(0.74, 0.72, 0.68), stain));
  const bevel = t.mul(groove).mul(-0.65);
  const pavingSlope = vec2(bevel.x.add(bevel.y.mul(0.065)), bevel.x.mul(-0.065).add(bevel.y)).add(
    fine.gb.sub(0.5).mul(0.045),
  );
  color = passeig.select(paving, regular);
  const tilt = cameraViewMatrix.mul(vec4(pavingSlope.x, 0, pavingSlope.y, 0)).xyz;
  const tangentSlope = vec2(tilt.dot(tangentView), tilt.dot(bitangentView as unknown as Node<"vec3">));
  slope = passeig.select(tangentSlope, slope);
  roughness = passeig.select(seams.mul(0.1).add(0.84), clamp(roughness.sub(stain.mul(0.1)), 0, 1));

  return { ...nodes, color, roughness, slope };
}

export function applyPaving(nodes: SurfaceNodes) {
  if (nodes.layer === "asphalt") return asphalt(nodes);
  if (nodes.layer === "panot") return panot(nodes);
  if (nodes.layer === "stone") return stone(nodes);
  return nodes;
}
