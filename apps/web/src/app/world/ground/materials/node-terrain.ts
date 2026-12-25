import { clamp, floor, max, mix, smoothstep, texture, vec2, vec3 } from "three/tsl";

import { joint, type SurfaceNodes } from "./node-base";
export function applyTerrain(nodes: SurfaceNodes) {
  const { layer, ground, fine, wide, mid } = nodes;
  let { color, roughness } = nodes;
  if (layer === "cobble") {
    color = color
      .mul(mix(0.72, 1.3, mid.r))
      .mul(mix(0.85, 1.12, fine.g))
      .mul(mix(0.9, 1.1, wide.g));
  } else if (layer === "concrete") {
    const seams = max(joint(ground.x.div(3), 0.0012), joint(ground.y.div(3), 0.0012));
    const stain = smoothstep(0.6, 0.8, fine.g.mul(0.45).add(mid.b.mul(0.25)).add(wide.r.mul(0.3)));
    color = color
      .mul(mix(0.7, 1.22, mid.r))
      .mul(mix(0.84, 1.12, fine.r))
      .mul(mix(0.88, 1.1, wide.g))
      .mul(seams.mul(-0.6).add(1))
      .mul(mix(vec3(1), vec3(0.74, 0.71, 0.67), stain));
    roughness = clamp(roughness.mul(0.3).add(0.62), 0, 1);
  } else if (layer === "soil") {
    color = color.mul(mix(0.76, 1.2, mid.r)).mul(mix(0.88, 1.1, fine.r));
    color = mix(color, color.mul(vec3(0.7, 0.72, 0.68)), smoothstep(0.55, 0.75, fine.g.mul(0.5).add(wide.r.mul(0.5))));
    roughness = clamp(roughness.mul(0.3).add(0.7), 0, 1);
  } else if (layer === "grass") {
    const dry = smoothstep(0.48, 0.74, mid.b.mul(0.35).add(wide.r.mul(0.65)));
    color = color.mul(mix(0.72, 1.3, mid.r)).mul(mix(0.85, 1.15, fine.r));
    const grey = color.dot(vec3(0.4, 0.5, 0.1));
    color = mix(color, vec3(grey).mul(vec3(1.55, 1.25, 0.62)), dry.mul(0.75));
    roughness = clamp(roughness.mul(0.25).add(0.72).add(dry.mul(0.045)), 0, 1);
  } else if (layer === "kerb") {
    const tone = texture(
      nodes.textures.noise,
      vec2(floor(ground.x).mul(0.377), floor(nodes.plan.x.div(40)).mul(0.17).add(0.31)),
    ).b;
    const face = smoothstep(0.16, 0.18, ground.y);
    color = color
      .mul(mix(0.78, 1.2, tone))
      .mul(mix(0.85, 1.1, mid.r))
      .mul(joint(ground.x, 0.004).mul(-0.7).add(1))
      .mul(
        mix(
          1,
          smoothstep(0.21, 0.31, ground.y.add(fine.r.mul(0.06)))
            .mul(-0.28)
            .add(1),
          face,
        ),
      );
  }
  return { ...nodes, color, roughness };
}
