import { abs, floor, fract, fwidth, max, mix, smoothstep, vec2, vec3 } from "three/tsl";

import { joint, unitTone, type SurfaceNodes } from "./node-base";
export function applyPark(nodes: SurfaceNodes) {
  const { layer, ground, fine } = nodes;
  let { color, roughness, slope } = nodes;
  if (layer === "parkBlue") {
    color = vec3(0.035, 0.105, 0.3).mul(mix(0.85, 1.12, fine.r));
    roughness = roughness.mul(0).add(0.76);
    slope = slope.mul(0.15);
  } else if (layer === "parkPlaza") {
    const band = smoothstep(0.16, 0.2, abs(fract(ground.x.add(2).div(4)).mul(4).sub(2))).oneMinus();
    const seams = max(joint(ground.x.div(0.4), 0.009), joint(ground.y.div(0.4), 0.009));
    color = mix(vec3(0.48, 0.22, 0.17), vec3(0.67, 0.62, 0.53), band)
      .mul(mix(0.83, 1.13, fine.r))
      .mul(seams.mul(-0.24).add(1));
    const line = abs(ground.x.sub(269));
    const paint = abs(line.sub(1.35)).min(fract(ground.y.div(2)).lessThan(0.5).select(line, 2));
    color = mix(color, vec3(0.76, 0.73, 0.65), smoothstep(0.034, fwidth(ground.x).add(0.034), paint).oneMinus());
    roughness = roughness.mul(0).add(0.87);
  } else if (layer === "parkWall") {
    const row = floor(ground.y.div(0.34));
    const rowTone = unitTone(nodes.textures.noise, vec2(row, 2), ground);
    const stagger = rowTone.sub(0.5).mul(0.55);
    const seams = max(
      joint(ground.y.div(0.34).add(fine.r.sub(0.5).mul(0.035)), 0.025),
      joint(ground.x.add(stagger).div(0.55).add(fine.g.sub(0.5).mul(0.035)), 0.025),
    );
    const unit = vec2(floor(ground.x.add(stagger).div(0.55)), row);
    const tone = unitTone(nodes.textures.noise, unit, ground);
    color = mix(
      vec3(0.43, 0.34, 0.23)
        .mul(mix(0.72, 1.26, tone))
        .mul(mix(0.82, 1.18, fine.r)),
      vec3(0.27, 0.24, 0.19),
      seams.mul(0.65),
    );
    roughness = roughness.mul(0).add(0.94);
  }
  return { ...nodes, color, roughness, slope };
}
