import { type DataTexture, type Matrix4, type MeshStandardMaterial, type Texture } from "three";
import {
  Fn,
  attribute,
  float,
  int,
  materialNormal,
  max,
  mix,
  normalLocal,
  normalViewGeometry,
  positionLocal,
  select,
  texture,
  transformNormalToView,
  uniform,
  uniformArray,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import { type Node } from "three/webgpu";

import { fleetCrease, fleetDamage } from "../fleet/gpu-damage";
import { skyShelter } from "./cabin-detail-node";
import { PaintMaterial } from "./paint-lighting";

/** Moving parts share the body draws. Each vertex stores a control index and a weight. */
export const CONTROLS = [
  "gear_lever",
  "gear_boot",
  "pedal_clutch",
  "pedal_brake",
  "pedal_throttle",
  "LIGHT_L",
  "LIGHT_R",
] as const;

/** Light that reaches a point the sky does not, bounced off everything around it. */
export const BOUNCE = 0.6;

/** Bind clear coat, moving panels and damage to the painted body. */
export function createPaint(
  flakes: DataTexture,
  moves: { value: Matrix4[] },
  model: string,
  panels: { mesh: { material: MeshStandardMaterial } }[],
) {
  const map: Texture | null = model.endsWith(".kn5") ? (panels[0]?.mesh.material.map ?? null) : null;
  const paint = new PaintMaterial({
    map,
    metalness: map ? 0.28 : 0.65,
    roughness: map ? 0.19 : 0.22,
    clearcoat: 1,
    clearcoatRoughness: map ? 0.04 : 0.075,
    normalMap: flakes,
  });
  if (map) flakes.repeat.set(90, 90);
  paint.normalScale.setScalar(map ? 0.025 : 0.1);
  const part = attribute("aPart", "vec4");
  const move = uniformArray<"mat4">(moves.value, "mat4").element(int(max(part.y.sub(1), 0)));
  const weight = select(part.y.greaterThan(0.5), part.z.div(255), float(0));
  paint.positionNode = mix(positionLocal, move.mul(vec4(positionLocal, 1)).xyz, weight);
  const hurt = Fn((builder) => (builder.geometry.hasAttribute("aHurt") ? attribute("aHurt", "vec4") : vec4(0)))();
  const damage = fleetDamage(positionLocal, hurt.xyz) as Node<"vec4">;
  const base = uniform(paint.color).rgb.mul(map ? texture(map, uv()).rgb : vec3(1));
  paint.colorNode = mix(base, vec3(0.13, 0.125, 0.12), damage.x);
  paint.roughnessNode = mix(float(paint.roughness), float(0.55), damage.x);
  paint.clearcoatNode = float(1).sub(damage.x);
  const movedNormal = transformNormalToView(
    mix(normalLocal, move.mul(vec4(normalLocal, 0)).xyz.normalize(), weight).normalize(),
  );
  const movement = movedNormal.sub(transformNormalToView(normalLocal));
  paint.normalNode = fleetCrease(positionLocal, hurt.y, materialNormal.add(movement)) as Node<"vec3">;
  paint.clearcoatNormalNode = fleetCrease(positionLocal, hurt.y, normalViewGeometry.add(movement)) as Node<"vec3">;
  paint.shelter = skyShelter(float(1), BOUNCE);
  paint.baked = !!map;
  return paint;
}
