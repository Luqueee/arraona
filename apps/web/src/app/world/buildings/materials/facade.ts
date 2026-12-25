import { DoubleSide, Vector3, type IUniform } from "three";
import {
  abs,
  attribute,
  clamp,
  float,
  floor,
  fwidth,
  mix,
  normalMap,
  normalWorld,
  positionWorld,
  select,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

import type { BuildingTextures } from "../textures";
import { wallLouvre } from "./louvre";
import { masonryFactor } from "./masonry";
import { openingSurface } from "./opening";
import { facadeReflection } from "./reflection";
import { facadeSun, installFacadeSun, installGlassSpecular } from "./sun";

export function facadeInputs(textures: BuildingTextures, night: IUniform<number>) {
  const nightNode = uniform(0).onRenderUpdate(() => night.value);
  const sunNode = uniform(new Vector3(0, 1, 0));
  const wall = attribute("aWall", "vec4");
  const trim = attribute("aTrim", "vec4");
  const frame = attribute("aFrame", "vec4");
  const shutter = attribute("aShutter", "vec4");
  // The writer stamps identical integers on every vertex of a panel. A tiny
  // perspective interpolation error in the seed can switch a whole window.
  const misc = varying(attribute("aMisc", "vec4")).setInterpolation("flat");
  const cell = varying(attribute("aCell", "vec4")).setInterpolation("flat").mul(0.001).max(0.001);
  const opening = varying(attribute("aOpen", "vec4")).setInterpolation("flat");
  const panel = uv();
  const layer = floor(wall.a.mul(255).add(0.5));
  const world = positionWorld;
  const tangent = vec3(normalWorld.z, 0, normalWorld.x.negate());
  const wallUv = vec2(world.dot(tangent), world.y);
  const scales = [2.4, 2.2, 1.3, 0.8, 3, 2.4, 3.6, 2.9, 1.12];
  let scale: Node<"float"> = float(scales[0]!);
  for (let i = 1; i < scales.length; i++) scale = select(layer.equal(i), float(scales[i]!), scale);
  const wallSample = texture(textures.color, wallUv.div(scale)).depth(layer);
  const wallNormal = texture(textures.normal, wallUv.div(scale)).depth(layer);
  return {
    nightNode,
    sunNode,
    wall,
    trim,
    frame,
    shutter,
    misc,
    cell,
    opening,
    panel,
    layer,
    wallSample,
    wallNormal,
    scales,
    wallUv,
    textures,
  };
}

function wallWeather(inputs: ReturnType<typeof facadeInputs>, geometry: { p: Node<"vec2">; halfWidth: Node<"float"> }) {
  const { misc, opening, panel, trim, wallUv, textures } = inputs;
  const { p, halfWidth } = geometry;
  const stain = texture(textures.color, wallUv.mul(0.071).add(misc.w.mul(0.013)))
    .depth(float(1))
    .g.mul(2);
  const streak = texture(textures.color, wallUv.mul(vec2(0.55, 0.045)).add(misc.w.mul(0.037)))
    .depth(float(1))
    .g.mul(2);
  const up = panel.y.sub(misc.x.mul(0.01).sub(300));
  const down = misc.y.mul(0.01).sub(300).sub(panel.y);
  const splash = up
    .max(0)
    .mul(-2.4)
    .exp()
    .mul(0.34)
    .mul(clamp(float(1.7).sub(stain), 0.2, 1));
  const eaves = smoothstep(0, 2.2, down)
    .oneMinus()
    .mul(smoothstep(0.72, 1.02, streak).oneMinus())
    .mul(0.45);
  const grime = smoothstep(0.6, 1, streak).oneMinus().mul(0.1);
  const sillY = p.y.negate().sub(trim.a.mul(0.255));
  const sill = smoothstep(halfWidth.sub(0.1), halfWidth.add(0.15), abs(p.x))
    .oneMinus()
    .mul(step(0, sillY))
    .mul(sillY.max(0).mul(-1.7).exp())
    .mul(smoothstep(0.75, 1.12, streak).oneMinus())
    .mul(step(0.5, opening.w))
    .mul(step(0.1, opening.x.mul(0.001)))
    .mul(0.4);
  const dirt = splash.add(eaves).add(grime).add(sill).min(0.55);
  return { stain, dirt };
}

function wallSurface(
  inputs: ReturnType<typeof facadeInputs>,
  geometry: { p: Node<"vec2">; halfWidth: Node<"float">; arch: Node<"float"> },
) {
  const { wall, trim, misc, opening, panel, layer, wallSample, wallUv, textures } = inputs;
  const { p, halfWidth, arch } = geometry;
  const surround = step(abs(p.x), halfWidth.add(trim.a.mul(0.51)))
    .mul(step(trim.a.mul(-0.28), p.y))
    .mul(step(p.y, arch.add(trim.a.mul(0.51))))
    .mul(step(0.5, opening.w));
  const plinth = step(panel.y, misc.z.mul(0.01).sub(300));
  const dressed = surround.max(plinth);
  const ashlar = layer.equal(4).or(plinth.greaterThan(0.5).and(misc.w.mod(2).greaterThan(0.5)));
  const dressedLayer = select(ashlar, float(4), float(0));
  const effectiveLayer = select(dressed.greaterThan(0.5), dressedLayer, layer);
  const dressedScale = select(ashlar, float(3), float(2.4));
  const dressedSample = texture(textures.color, wallUv.div(dressedScale)).depth(dressedLayer);
  const dressedNormal = texture(textures.normal, wallUv.div(dressedScale)).depth(dressedLayer);
  const sample = select(dressed.greaterThan(0.5), dressedSample.rgb, wallSample.rgb);
  const normalSample = select(dressed.greaterThan(0.5), dressedNormal.rgb, inputs.wallNormal.rgb);
  const tint = select(dressed.greaterThan(0.5), trim.rgb.pow(2.2), wall.rgb.pow(2.2));
  const { stain, dirt } = wallWeather(inputs, { p, halfWidth });
  const wallColor = tint
    .mul(mix(vec3(1), sample.mul(2), select(effectiveLayer.lessThan(1.5), float(0.75), float(1))))
    .mul(mix(float(1), stain, 0.28))
    .mul(masonryFactor(wallUv, effectiveLayer, misc.w))
    .mul(mix(vec3(1), vec3(0.4, 0.365, 0.33), dirt));
  const distance = abs(p.x)
    .sub(halfWidth)
    .max(p.y.negate().max(p.y.sub(arch)))
    .sub(trim.a.mul(0.51));
  const contact = distance.max(0).mul(-26).exp().mul(0.22).mul(surround.oneMinus()).mul(step(0.5, opening.w));
  const strength = select(effectiveLayer.lessThan(1.5), float(0.65), float(1));
  const normalColor = vec3(normalSample.rg.sub(0.5).mul(strength).add(0.5), 1);
  const roughness = select(
    effectiveLayer.equal(8),
    clamp(normalSample.b, 0.35, 1).max(0.68),
    clamp(normalSample.b, 0.35, 1),
  );
  return { color: wallColor, ao: contact.oneMinus(), normalColor, roughness };
}

function openingGeometry(inputs: ReturnType<typeof facadeInputs>) {
  const { panel, cell, opening } = inputs;
  const p = vec2(panel.x.mod(cell.x).sub(cell.x.mul(0.5)), panel.y.mod(cell.y).sub(opening.x.mul(0.001)));
  const halfWidth = cell.z.mul(0.5);
  const arch = cell.w.sub(
    opening.z.mul(0.001).mul(
      float(1).sub(
        float(1)
          .sub(clamp(p.x.div(halfWidth), -1, 1).pow(2))
          .sqrt(),
      ),
    ),
  );
  const pixel = fwidth(panel).max(0.0001);
  const inside = clamp(halfWidth.sub(abs(p.x)).div(pixel.x).add(0.5), 0, 1)
    .mul(clamp(p.y.min(arch.sub(p.y)).div(pixel.y).add(0.5), 0, 1))
    .mul(step(0.5, opening.w));
  return { p, halfWidth, arch, inside };
}

export function facadeMaterial(inputs: ReturnType<typeof facadeInputs>) {
  const { nightNode, frame, trim, shutter, misc, cell, opening, panel } = inputs;
  const { p, halfWidth, arch, inside } = openingGeometry(inputs);
  const surface = openingSurface({
    p,
    cellId: floor(panel.div(cell.xy)),
    cell,
    opening,
    misc,
    frame,
    trim,
    shutter,
    night: nightNode,
    textures: inputs.textures,
  });
  const wallSurfaceNode = wallSurface(inputs, { p, halfWidth, arch });
  const leaf = wallLouvre({ p, cellId: floor(panel.div(cell.xy)), cell, misc, shutter, frame });
  const sun = facadeSun({
    point: p,
    hit: surface.hit,
    depth: surface.hitDepth,
    inside,
    cell,
    opening,
    direction: inputs.sunNode,
  });
  const facade = new MeshStandardNodeMaterial({
    name: "building-facade",
    roughness: 1,
    metalness: 0,
    side: DoubleSide,
  });
  const albedo = mix(mix(wallSurfaceNode.color, leaf.color, leaf.mask), surface.color, inside);
  facade.colorNode = albedo;
  facade.normalNode = normalMap(mix(wallSurfaceNode.normalColor, surface.normalColor, inside));
  facade.roughnessNode = mix(mix(wallSurfaceNode.roughness, float(0.62), leaf.mask), surface.roughness, inside);
  facade.metalnessNode = surface.metalness.mul(inside);
  facade.aoNode = mix(wallSurfaceNode.ao.mul(mix(leaf.ao, float(1), leaf.mask)), surface.ao, inside);
  facade.receivedShadowPositionNode = sun.position;
  const glass = surface.glass.mul(inside);
  const reflection = facadeReflection(glass, surface.roughness, nightNode, { panel, misc });
  installFacadeSun(facade, sun.factor, reflection);
  installGlassSpecular(facade, glass);
  const windows = mix(surface.roomEmission, surface.farEmission, surface.lod).mul(inside);
  facade.emissiveNode = windows;
  return { facade, albedo, windows };
}
