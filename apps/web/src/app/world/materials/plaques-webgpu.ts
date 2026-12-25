import type { Texture } from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import { abs, distance, float, min, mix, smoothstep, texture, uv, vec2, vec3 } from "three/tsl";

/** Pale stone plaque, recessed screws, and the shared lettering sheet. */
export function createPlaqueNodeMaterial(map: Texture) {
  const material = new MeshStandardNodeMaterial({ roughness: 0.55 });
  const coord = uv();
  const p = abs(coord.add(vec2(2, 0)));
  const screw = distance(p, vec2(0.329, 0.15));
  const edge = min(float(0.36).sub(p.x), float(0.18).sub(p.y));
  const relief = float(0.74)
    .add(smoothstep(0, 0.008, edge).mul(0.26))
    .mul(float(0.15).add(smoothstep(0.009, 0.016, screw).mul(0.85)));
  const stone = vec3(0.73, 0.71, 0.65).mul(coord.x.lessThan(-1.5).select(relief, 1));
  const ink = coord.x.lessThan(0).select(0, smoothstep(0.22, 0.62, texture(map, coord).r));
  material.colorNode = mix(stone, vec3(0.31, 0.016, 0.026), ink);
  material.addEventListener("dispose", () => map.dispose());
  return material;
}
