import type { Texture } from "three";
import {
  abs,
  attribute,
  clamp,
  dFdx,
  dFdy,
  fract,
  fwidth,
  mix,
  positionWorld,
  smoothstep,
  texture,
  uv,
  vec2,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

import type { GroundLayer as Layer } from "@arraona/engine";

import type { Photo, TextureSet } from "./textures";
function surfaceScale(layer: Layer) {
  if (layer === "asphalt" || layer === "marking") return 4;
  if (["panot", "soil", "grass"].includes(layer)) return 2;
  if (layer === "stone" || layer.startsWith("park")) return 2.4;
  if (layer === "cobble") return 2.02;
  if (layer === "concrete") return 3;
  if (layer === "apron") return 6;
  return 1;
}
function fineNoise(textures: TextureSet) {
  const plan = positionWorld.xz;
  const turned = vec2(plan.x.mul(0.8).sub(plan.y.mul(0.6)), plan.x.mul(0.6).add(plan.y.mul(0.8)));
  return clamp(
    texture(textures.noise, plan.div(6.7).add(0.63))
      .rgb.add(texture(textures.noise, turned.div(9.3)).gbr)
      .mul(0.75)
      .sub(0.25),
    0,
    1,
  );
}

export interface SurfaceNodes {
  layer: Layer;
  textures: TextureSet;
  photo: Photo;
  ground: Node<"vec2">;
  plan: Node<"vec2">;
  data: Node<"vec4">;
  wide: Node<"vec3">;
  mid: Node<"vec3">;
  fine: Node<"vec3">;
  albedo: Node<"vec4">;
  color: Node<"vec3">;
  alpha: Node<"float">;
  roughness: Node<"float">;
  slope: Node<"vec2">;
}

export function baseNodes(
  layer: Layer,
  textures: TextureSet,
  photo: Photo,
  family: keyof Pick<
    TextureSet,
    "asphalt_c" | "panot_c" | "stone_c" | "cobble_c" | "concrete_c" | "soil_c" | "grass_c" | "kerb_c" | "covers_c"
  >,
): SurfaceNodes {
  const normalName = family.replace(/_c$/, "_n") as keyof TextureSet;
  const ground = uv();
  const plan = positionWorld.xz;
  const data = layer === "asphalt" || layer === "marking" || layer === "cover" ? attribute("data", "vec4") : vec4(0);
  const wide = texture(textures.noise, plan.div(173)).rgb;
  const mid = texture(textures.noise, plan.yx.div(47).add(0.31)).rgb;
  const fine = fineNoise(textures);
  const scale = surfaceScale(layer);
  const surfaceUv = layer === "marking" ? plan.div(scale) : ground.div(scale);
  const albedo = texture(textures[family], surfaceUv);
  const packed = texture(textures[normalName], surfaceUv);
  let color = albedo.rgb;
  const alpha = albedo.a.mul(0).add(1);
  let roughness = packed.b;
  let slope = packed.rg.mul(2).sub(1);
  const alternate = (
    { asphalt: 5.3, concrete: 4.1, soil: 2.9, grass: 2.7, apron: 9.1 } as Partial<Record<Layer, number>>
  )[layer];
  if (alternate) {
    const p = ground.div(alternate).add(0.37);
    const rotated = vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8)));
    const sample = texture(textures[normalName], rotated);
    const n = sample.rg.mul(2).sub(1);
    const turnSlope = vec2(n.x.mul(0.8).add(n.y.mul(0.6)), n.x.mul(-0.6).add(n.y.mul(0.8)));
    const swap = smoothstep(
      0.42,
      0.58,
      layer === "apron" ? mid.g : mid.g.add(fine.b.sub(0.5).mul(layer === "concrete" ? 0.3 : 0.35)),
    );
    color = mix(color, texture(textures[family], rotated).rgb, swap);
    roughness = mix(roughness, sample.b, swap);
    slope = mix(slope, turnSlope, swap);
  }
  return { layer, textures, photo, ground, plan, data, wide, mid, fine, albedo, color, alpha, roughness, slope };
}

/** Sample a paving unit with gradients that fade small units into their average. */
export function unitTone(noise: Texture, id: typeof positionWorld.xz, p: typeof positionWorld.xz) {
  return texture(noise, id.mul(vec2(37, 57)).add(0.5).div(256)).grad(dFdx(p).mul(0.2), dFdy(p).mul(0.2)).b;
}
export function joint(coordinate: typeof positionWorld.x, width: number) {
  const w = fwidth(coordinate);
  const d = abs(fract(coordinate.add(0.5)).sub(0.5));
  return smoothstep(width, w.mul(1.2).add(width), d)
    .oneMinus()
    .mul(
      clamp(
        w
          .max(0.00001)
          .reciprocal()
          .mul(width * 2.5),
        0,
        1,
      ),
    );
}
