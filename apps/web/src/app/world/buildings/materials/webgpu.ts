import { DoubleSide, MeshDepthMaterial } from "three";
import type { DataTexture, IUniform } from "three";
import {
  abs,
  attribute,
  clamp,
  float,
  floor,
  fract,
  mix,
  normalMap,
  normalWorld,
  positionLocal,
  positionWorld,
  select,
  sin,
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

import { CELL } from "@arraona/shared";

import type { BuildingTextures } from "../textures";

function facadeInputs(textures: BuildingTextures, night: IUniform<number>) {
  const nightNode = uniform(0).onRenderUpdate(() => night.value);
  const wall = attribute("aWall", "vec4");
  const trim = attribute("aTrim", "vec4");
  const frame = attribute("aFrame", "vec4");
  const shutter = attribute("aShutter", "vec4");
  // The writer stamps identical integers on every vertex of a panel. A tiny
  // perspective interpolation error in the seed can switch a whole window.
  const misc = varying(attribute("aMisc", "vec4")).setInterpolation("flat");
  const cell = varying(attribute("aCell", "vec4")).setInterpolation("flat").mul(0.001);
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
  return { nightNode, wall, trim, frame, shutter, misc, cell, opening, panel, layer, wallSample, wallNormal, scales };
}

function facadeMaterial(inputs: ReturnType<typeof facadeInputs>) {
  const { nightNode, wall, trim, frame, shutter, misc, cell, opening, panel, layer, wallSample, wallNormal } = inputs;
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
  const inside = step(abs(p.x), halfWidth).mul(step(0, p.y)).mul(step(p.y, arch)).mul(step(0.5, opening.w));
  const edge = abs(p.x)
    .greaterThan(halfWidth.sub(0.055))
    .or(p.y.lessThan(0.055))
    .or(p.y.greaterThan(arch.sub(0.055)));
  const mullion = abs(p.x).lessThan(0.025);
  const cellId = floor(panel.div(cell.xy));
  const seed = fract(sin(cellId.dot(vec2(12.9898, 78.233)).add(misc.w)).mul(43758.5453));
  const shut = seed.lessThan(frame.a).and(shutter.a.greaterThan(0.5 / 255));
  const closedDoor = opening.w.equal(5).or(opening.w.equal(7)).or(opening.w.equal(10));
  const pane = select(shut, shutter.rgb.pow(2.2).mul(0.8), vec3(0.045, 0.043, 0.04));
  const glass = select(edge.or(mullion), frame.rgb.pow(2.2), select(closedDoor, frame.rgb.pow(2.2).mul(0.82), pane));
  const surround = step(abs(p.x), halfWidth.add(trim.a.mul(0.51)))
    .mul(step(trim.a.mul(-0.28), p.y))
    .mul(step(p.y, arch.add(trim.a.mul(0.51))))
    .mul(step(0.5, opening.w));
  const tint = mix(wall.rgb.pow(2.2), trim.rgb.pow(2.2), surround);
  const wallColor = tint.mul(mix(vec3(1), wallSample.rgb.mul(2), select(layer.lessThan(2), float(0.75), float(1))));
  const facade = new MeshStandardNodeMaterial({ roughness: 1, metalness: 0, side: DoubleSide });
  const albedo = mix(wallColor, glass, inside);
  facade.colorNode = albedo;
  facade.normalNode = normalMap(wallNormal.rgb);
  facade.roughnessNode = mix(clamp(wallNormal.b, 0.35, 1), float(0.12), inside);
  const lamp = seed.lessThan(0.34).or(opening.w.equal(4)).and(shut.not()).and(closedDoor.not());
  const windows = vec3(1, 0.62, 0.32)
    .mul(nightNode)
    .mul(inside)
    .mul(select(edge.or(mullion).or(lamp.not()), float(0), float(1)))
    .mul(0.14);
  facade.emissiveNode = windows;
  return { facade, albedo, windows };
}

function solidMaterials(textures: BuildingTextures, scales: number[]) {
  const solidColor = attribute("aColor", "vec4");
  const solidLayer = floor(solidColor.a.mul(255).add(0.5));
  let solidScale: Node<"float"> = float(scales[0]!);
  for (let i = 1; i < scales.length; i++) solidScale = select(solidLayer.equal(i), float(scales[i]!), solidScale);
  const solidTex = texture(textures.color, uv().div(solidScale)).depth(clamp(solidLayer, 0, 8));
  const solidNormal = texture(textures.normal, uv().div(solidScale)).depth(clamp(solidLayer, 0, 8));
  const sign = texture(textures.signs, uv().mul(vec2(1, 16 / 18)));
  const solid = new MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, side: DoubleSide });
  solid.colorNode = select(
    solidLayer.equal(254),
    sign.rgb.mul(0.9),
    solidColor.rgb.pow(2.2).mul(select(solidLayer.lessThan(9), solidTex.rgb.mul(2), vec3(1))),
  );
  solid.normalNode = normalMap(select(solidLayer.lessThan(9), solidNormal.rgb, vec3(0.5, 0.5, 1)));
  const detail = solid.clone();
  const railData = attribute("aRail", "vec4");
  const railSize = railData.xy.mul(0.001);
  const railStyle = floor(railData.z.add(0.5));
  const pitch = railSize.x.div(railSize.x.div(0.115).add(0.5).floor().max(1));
  const barX = uv().x.mod(pitch).sub(pitch.mul(0.5)).abs();
  const bars = step(barX, 0.0075);
  const handrail = step(abs(uv().y.sub(railSize.y.sub(0.022))), 0.022);
  const foot = step(abs(uv().y.sub(0.07)), 0.01);
  const horizontalPitch = railSize.y.sub(0.1).div(6);
  const horizontal = step(abs(uv().y.mod(horizontalPitch).sub(horizontalPitch.mul(0.5))), 0.009);
  const posts = step(abs(uv().x.mod(1.1).sub(0.55)), 0.018);
  const coverage = select(
    railStyle.equal(2),
    handrail.max(horizontal).max(posts),
    select(railStyle.equal(3), handrail.max(step(abs(uv().x.mod(1.2)), 0.02)).max(0.34), handrail.max(foot).max(bars)),
  );
  const rail = new MeshStandardNodeMaterial({
    roughness: 0.62,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    alphaTest: 0.004,
  });
  rail.colorNode = solidColor.rgb.pow(2.2);
  rail.opacityNode = coverage.mul(step(uv().y, railSize.y));
  return { solid, detail, rail };
}

/** Materials for building attributes and texture arrays on the WebGPU renderer. */
export function createWebGPUBuildingMaterials(textures: BuildingTextures, night: IUniform<number>) {
  const inputs = facadeInputs(textures, night);
  const { nightNode, panel, misc } = inputs;
  const { facade, albedo, windows } = facadeMaterial(inputs);
  const { solid, detail, rail } = solidMaterials(textures, inputs.scales);
  const depth = new MeshDepthMaterial({ side: DoubleSide });
  const railDepth = new MeshDepthMaterial({ side: DoubleSide });
  return {
    facade,
    facadeForCell(map: DataTexture) {
      const wall = facade.clone();
      const streetUv = positionLocal.xz.mul((1 - 2 / map.image.width) / CELL).add(0.5);
      const lightMap = texture(map, streetUv, float(0));
      lightMap.onObjectUpdate(({ object }) => object!.userData.streetLight);
      const light = lightMap.r;
      const falloff = smoothstep(1, 6, panel.y.sub(misc.x.mul(0.01).sub(300))).oneMinus();
      const bounce = light
        .pow(3)
        .mul(falloff)
        .mul(nightNode)
        .mul(1 / Math.PI);
      wall.emissiveNode = windows.add(albedo.mul(vec3(0.32, 0.17, 0.07)).mul(bounce));
      return wall;
    },
    solid,
    detail,
    rail,
    depth,
    railDepth,
    dispose() {
      facade.dispose();
      solid.dispose();
      detail.dispose();
      rail.dispose();
      depth.dispose();
      railDepth.dispose();
      textures.color.dispose();
      textures.normal.dispose();
      textures.signs.dispose();
    },
  };
}
