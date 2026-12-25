import {
  abs,
  attribute,
  clamp,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  normalMap,
  positionView,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshStandardNodeMaterial } from "three/webgpu";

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

function baseNodes(
  layer: Layer,
  textures: TextureSet,
  photo: Photo,
  family: keyof Pick<
    TextureSet,
    "asphalt_c" | "panot_c" | "stone_c" | "cobble_c" | "concrete_c" | "soil_c" | "grass_c" | "kerb_c" | "covers_c"
  >,
) {
  const normalName = family.replace(/_c$/, "_n") as keyof TextureSet;
  const ground = uv();
  const plan = positionWorld.xz;
  const data = layer === "asphalt" || layer === "marking" || layer === "cover" ? attribute("data", "vec4") : vec4(0);
  const wide = texture(textures.noise, plan.div(173)).rgb;
  const mid = texture(textures.noise, plan.yx.div(47).add(0.31)).rgb;
  const fine = clamp(texture(textures.noise, plan.div(6.7).add(0.63)).rgb.mul(0.75).sub(0.25), 0, 1);
  const scale = surfaceScale(layer);
  const surfaceUv = layer === "marking" ? plan.div(scale) : ground.div(scale);
  const albedo = texture(textures[family], surfaceUv);
  const packed = texture(textures[normalName], surfaceUv);
  const color = albedo.rgb.mul(mix(0.84, 1.16, mid.r)).mul(mix(0.9, 1.1, wide.g));
  const alpha = albedo.a.mul(0).add(1);
  const roughness = packed.b;
  const slope = packed.rg.mul(2).sub(1);
  return { layer, textures, photo, ground, plan, data, wide, mid, fine, albedo, color, alpha, roughness, slope };
}

type SurfaceNodes = ReturnType<typeof baseNodes>;

function joint(coordinate: typeof positionWorld.x, width: number) {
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

function applyPaving(nodes: SurfaceNodes) {
  const { layer, data, wide, mid, fine, textures, ground, plan } = nodes;
  let { color, roughness, slope } = nodes;
  if (layer === "asphalt") {
    const lane = abs(fract(data.x).sub(0.5));
    const wheel = smoothstep(0.05, 0.15, abs(lane.sub(0.225)))
      .oneMinus()
      .mul(data.y);
    const aged = smoothstep(0.54, 0.68, wide.r.mul(0.6).add(mid.r.mul(0.4)).add(fine.b.sub(0.5).mul(0.12)));
    const cracks = texture(textures.cracks_c, ground.div(3)).rgb;
    color = mix(color, cracks, aged.mul(0.85)).mul(wheel.mul(-0.3).add(1));
    roughness = clamp(roughness.mul(0.25).add(0.72).sub(wheel.mul(0.07)), 0, 1);
    slope = slope.mul(wheel.mul(-0.3).add(1));
  } else if (layer === "panot") {
    const seams = max(joint(ground.x.div(0.2), 0.012), joint(ground.y.div(0.2), 0.012));
    const tile = texture(textures.noise, floor(ground.div(0.2)).mul(vec2(37, 57)).add(0.5).div(256)).b;
    const stain = smoothstep(0.62, 0.78, fine.r.mul(0.55).add(mid.g.mul(0.45)));
    color = color
      .mul(mix(0.84, 1.16, tile))
      .mul(seams.mul(-0.2).add(1))
      .mul(mix(vec3(1), vec3(0.68, 0.66, 0.63), stain));
    roughness = clamp(roughness.sub(stain.mul(0.12)).add(seams.mul(0.05)), 0, 1);
  } else if (layer === "stone") {
    const grid = vec2(plan.x.sub(plan.y.mul(0.065)), plan.x.mul(0.065).add(plan.y));
    const passeig = plan.y
      .greaterThanEqual(5)
      .and(plan.y.lessThan(154))
      .and(grid.x.greaterThanEqual(143))
      .and(grid.x.lessThan(170));
    const seams = max(joint(grid.x.div(0.6), 0.01), joint(grid.y.div(0.4), 0.015));
    const slab = texture(
      textures.noise,
      floor(grid.div(vec2(0.6, 0.4)))
        .mul(vec2(37, 57))
        .add(0.5)
        .div(256),
    ).b;
    const paving = vec3(0.46, 0.455, 0.445)
      .mul(slab.sub(0.5).mul(0.22).add(1))
      .mul(mix(0.86, 1.12, fine.r))
      .mul(seams.mul(-0.5).add(1));
    color = passeig.select(paving, color);
    roughness = passeig.select(seams.mul(0.1).add(0.84), roughness);
  }
  return { ...nodes, color, roughness, slope };
}

function applyTerrain(nodes: SurfaceNodes) {
  const { layer, ground, fine, wide, mid } = nodes;
  let { color, roughness } = nodes;
  if (layer === "concrete") {
    const seams = max(joint(ground.x.div(3), 0.0012), joint(ground.y.div(3), 0.0012));
    color = color.mul(seams.mul(-0.6).add(1));
    roughness = clamp(roughness.mul(0.3).add(0.62), 0, 1);
  } else if (layer === "soil") {
    color = mix(color, color.mul(vec3(0.7, 0.72, 0.68)), smoothstep(0.55, 0.75, fine.g.mul(0.5).add(wide.r.mul(0.5))));
    roughness = clamp(roughness.mul(0.3).add(0.7), 0, 1);
  } else if (layer === "grass") {
    const dry = smoothstep(0.48, 0.74, mid.b.mul(0.35).add(wide.r.mul(0.65)));
    const grey = color.dot(vec3(0.4, 0.5, 0.1));
    color = mix(color, vec3(grey).mul(vec3(1.55, 1.25, 0.62)), dry.mul(0.75));
    roughness = clamp(roughness.mul(0.25).add(0.72).add(dry.mul(0.045)), 0, 1);
  } else if (layer === "kerb") {
    color = color.mul(joint(ground.x, 0.004).mul(-0.7).add(1));
  }
  return { ...nodes, color, roughness };
}

function applyDecals(nodes: SurfaceNodes) {
  const { layer, photo, plan, textures, data, ground, albedo, mid } = nodes;
  let { color, alpha, roughness, slope } = nodes;
  if (layer === "apron") {
    const frame = uniform(photo.frame.value).onRenderUpdate(() => photo.frame.value);
    const seen = plan.sub(frame.xy).div(frame.zw);
    const photograph = texture(photo.map.value, vec2(seen.x, seen.y.oneMinus()))
      .onRenderUpdate(() => photo.map.value)
      .rgb.mul(0.62);
    const near = smoothstep(20, 160, length(positionView)).oneMinus();
    color = mix(photograph, color, near.mul(0.75));
    slope = slope.mul(near).mul(0.6);
    roughness = roughness.mul(0).add(0.95);
  } else if (layer === "marking") {
    const grit = texture(textures.noise, plan.div(1.3)).b;
    const sign = data.w.greaterThan(7.5);
    const tint = sign.select(data.w.sub(8), data.w);
    const paint = tint
      .lessThan(1)
      .select(
        vec3(0.62, 0.615, 0.59),
        tint
          .lessThan(2.5)
          .select(vec3(0.62, 0.36, 0.035), tint.lessThan(3.5).select(vec3(0.03, 0.13, 0.42), vec3(0.42, 0.05, 0.035))),
      );
    const shape = texture(textures.symbols, ground).r;
    const edge = data.x.sub(abs(ground.y));
    const soft = fwidth(ground.y).add(0.002);
    const painted = abs(data.w.sub(1)).greaterThan(0.5);
    const cover = smoothstep(0.2, 0.4, grit).mul(
      sign.select(smoothstep(0.35, 0.65, shape), smoothstep(soft.negate(), soft, edge)),
    );
    color = painted.select(paint.mul(mix(0.82, 1, grit)), color.mul(mix(0.42, 0.85, data.z)));
    alpha = painted.select(cover.mul(0.95), smoothstep(soft.negate(), soft, edge).mul(0.9));
    roughness = roughness.mul(0).add(0.72);
  } else if (layer === "cover") {
    alpha = albedo.a;
    color = color.mul(mix(0.8, 1.15, mid.r));
  }
  return { ...nodes, color, alpha, roughness, slope };
}

function applyPark(nodes: SurfaceNodes) {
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
    roughness = roughness.mul(0).add(0.87);
  } else if (layer === "parkWall") {
    const seams = max(joint(ground.y.div(0.34), 0.025), joint(ground.x.div(0.55), 0.025));
    color = mix(vec3(0.43, 0.34, 0.23).mul(mix(0.82, 1.18, fine.r)), vec3(0.27, 0.24, 0.19), seams.mul(0.65));
    roughness = roughness.mul(0).add(0.94);
  }
  return { ...nodes, color, roughness, slope };
}

/** Experimental node equivalent of the ground material. Coordinates remain in cell space for UVs and world space for noise. */
export function createGroundNodeMaterial(
  layer: Layer,
  textures: TextureSet,
  photo: Photo,
  family: keyof Pick<
    TextureSet,
    "asphalt_c" | "panot_c" | "stone_c" | "cobble_c" | "concrete_c" | "soil_c" | "grass_c" | "kerb_c" | "covers_c"
  >,
) {
  const initial = baseNodes(layer, textures, photo, family);
  const nodes = applyPark(applyDecals(applyTerrain(applyPaving(initial))));
  const { color, alpha, roughness, slope } = nodes;
  const z = max(slope.dot(slope).oneMinus(), 0.05).sqrt();
  const decal = layer === "marking" || layer === "cover";
  const material = new MeshStandardNodeMaterial({
    metalness: layer === "cover" ? 0.35 : 0,
    roughness: 1,
    transparent: decal,
    depthWrite: !decal,
    polygonOffset: decal || layer === "kerb",
    polygonOffsetFactor: -1,
    polygonOffsetUnits: decal ? -4 : -2,
  });
  material.colorNode = vec4(color, alpha);
  material.roughnessNode = roughness;
  material.normalNode = normalMap(vec3(slope.mul(0.5).add(0.5), z.mul(0.5).add(0.5)));
  return material;
}
