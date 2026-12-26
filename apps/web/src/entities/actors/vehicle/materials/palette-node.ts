import { type CanvasTexture, type Color, type Matrix4, Texture, type Vector3, type Vector4 } from "three";
import {
  Fn,
  abs,
  attribute,
  clamp,
  float,
  int,
  length,
  max,
  mix,
  normalLocal,
  normalView,
  normalViewGeometry,
  output,
  positionLocal,
  select,
  smoothstep,
  texture,
  transformNormalToView,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
  positionViewDirection,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

import type { RearView } from "../cabin";
import { fleetDamage } from "../fleet/gpu-damage";
import { cabinDetail, skyShelter } from "./cabin-detail-node";
import { BOUNCE } from "./paint-material";
import { PaneMaterial } from "./pane-lighting";
import { SolidMaterial } from "./solid-lighting";

interface PaletteNodes {
  diffused: boolean;
  roundLamps: boolean;
  tint: { value: Vector4[] };
  finish: { value: Vector3[] };
  glow: { value: Color[] };
  moves: { value: Matrix4[] };
  backlight: { value: number };
  optics: { value: number };
}

/** A node material reads the live palette tables. */
function common(palette: PaletteNodes, material: MeshStandardNodeMaterial, hasNormalMap = false) {
  const part = attribute("aPart", "vec4");
  const hurt = Fn((builder) => (builder.geometry.hasAttribute("aHurt") ? attribute("aHurt", "vec4") : vec4(0)))();
  const index = int(part.x.add(0.5));
  const tint = uniformArray<"vec4">(palette.tint.value, "vec4").element(index);
  const finish = uniformArray<"vec3">(palette.finish.value, "vec3").element(index);
  const glow = uniformArray<"color">(palette.glow.value, "color").element(index);
  const moveIndex = int(max(part.y.sub(1), 0));
  const move = uniformArray<"mat4">(palette.moves.value, "mat4").element(moveIndex);
  const weight = select(part.y.greaterThan(0.5), part.z.div(255), float(0));
  material.positionNode = mix(positionLocal, move.mul(vec4(positionLocal, 1)).xyz, weight);
  if (!hasNormalMap) {
    material.normalNode = transformNormalToView(
      mix(normalLocal, move.mul(vec4(normalLocal, 0)).xyz.normalize(), weight).normalize(),
    );
  }
  material.roughnessNode = tint.w;
  return { part, hurt, tint, finish, glow };
}

export function solidPalette(
  palette: PaletteNodes,
  page: CanvasTexture,
  decals: Texture[],
  ...[normalMap, rear]: [normalMap: Texture | null, rear?: RearView]
) {
  const material = new SolidMaterial({ normalMap });
  const { part, hurt, tint, finish, glow } = common(palette, material, normalMap !== null);
  const dashboard = abs(finish.y.add(1)).lessThan(0.5);
  const pageColor = select(dashboard, texture(page, uv()).rgb, vec3(1));
  let color = select(dashboard, pageColor.mul(0.8), tint.rgb).mul(float(1).sub(hurt.z.mul(0.8)));
  decals.forEach((map, i) => {
    color = color.mul(select(abs(finish.y.add(i + 2)).lessThan(0.5), texture(map, uv()).rgb, vec3(1)));
  });
  const bare = (fleetDamage(positionLocal, hurt.xyz) as Node<"vec4">).x;
  color = select(finish.z.equal(0), mix(color, vec3(0.16), bare.mul(0.8)), color);
  const detail = cabinDetail(finish.y);
  color = color.mul(detail.color);
  material.colorNode = color;
  material.roughnessNode = detail.roughness(tint.w);
  if (!normalMap) material.normalNode = detail.normal((material.normalNode ?? normalViewGeometry) as Node<"vec3">);
  material.shelter = skyShelter(finish.z, BOUNCE);
  material.metalnessNode = finish.x;
  applySolidEmission(palette, material, { part, hurt, finish, glow, color, pageColor });
  applyRearView(material, finish, rear);
  return material;
}

function applySolidEmission(
  palette: PaletteNodes,
  material: MeshStandardNodeMaterial,
  {
    part,
    hurt,
    finish,
    glow,
    color,
    pageColor,
  }: {
    part: ReturnType<typeof common>["part"];
    hurt: ReturnType<typeof common>["hurt"];
    finish: ReturnType<typeof common>["finish"];
    glow: ReturnType<typeof common>["glow"];
    color: ReturnType<typeof common>["tint"]["rgb"];
    pageColor: ReturnType<typeof common>["tint"]["rgb"];
  },
) {
  const optics = uniform(0).onRenderUpdate(() => palette.optics.value);
  const facing = clamp(normalView.dot(positionViewDirection), 0, 1);
  // One soft hot spot where the lens faces the eye; a repeating grid reads as a row of balls.
  const core = facing.pow(4);
  const optical = select(
    part.w.greaterThan(0).and(optics.greaterThan(0).or(part.w.equal(3))),
    float(1).add(abs(optics).mul(part.w).mul(core)),
    float(1),
  );
  const mask = select(finish.y.lessThan(-1.5), color, pageColor);
  const backlight = uniform(0).onRenderUpdate(() => palette.backlight.value);
  let gain = optical;
  if (palette.diffused) gain = rearDiffusion(part.w, optics, optical);
  else if (palette.roundLamps) gain = roundRearLamps(part.w, optics, optical);
  material.emissiveNode = glow.rgb
    .mul(mask)
    .mul(float(1).sub(hurt.z))
    .mul(gain)
    .add(select(finish.z.greaterThan(0), color.mul(backlight), vec3(0)));
}

function applyRearView(
  material: MeshStandardNodeMaterial,
  finish: ReturnType<typeof common>["finish"],
  rear?: RearView,
) {
  if (rear) {
    const seated = uniform(false).onRenderUpdate(() => rear.seated.value);
    const reverse = uniform(false).onRenderUpdate(() => rear.reverse.value);
    // Render targets keep their top row first; the mirror UVs start at the bottom.
    const rearUv = vec2(uv().x, select(reverse, uv().y.mul(0.5).add(0.5), uv().y).oneMinus());
    const empty = new Texture();
    material.addEventListener("dispose", () => empty.dispose());
    const feed = texture(rear.image.value ?? empty, rearUv).onRenderUpdate(() => rear.image.value ?? empty);
    const image = feed.rgb.mul(vec3(0.82, 0.88, 0.91));
    material.outputNode = vec4(
      select(seated.and(finish.z.lessThan(0)), mix(image, output.rgb, 0.06), output.rgb),
      output.a,
    );
  }
}

function fluting(count: number) {
  const grooves = abs(uv().x.mul(count).fract().sub(0.5));
  const resolved = smoothstep(0.3, 1.1, uv().x.fwidth().mul(count)).oneMinus();
  return mix(1, smoothstep(0, 0.45, grooves).mul(0.38).add(0.81), resolved);
}

function rearDiffusion(code: Node<"float">, night: Node<"float">, base: Node<"float">) {
  // Continuous falloff across the cover, independent of the reflector's faceted normals.
  const p = uv().sub(0.5).mul(vec2(2.4, 2));
  const core = float(1).div(p.dot(p).mul(2.8).add(1));
  // Night exposure and bloom already amplify the red channel.
  const spread = core
    .mul(2.9)
    .add(0.09)
    .mul(mix(1, 0.22, abs(night)));
  return select(code.equal(3).or(code.equal(6)), spread, base);
}

/** Two red lamps per side, each a reflector ring around a hot centre; the inner cell stays dark smoked glass. */
function roundRearLamps(code: Node<"float">, night: Node<"float">, base: Node<"float">) {
  const radius = length(vec2(uv().x.fract(), uv().y).sub(0.5).mul(2));
  const disc = smoothstep(0.78, 0.9, radius).oneMinus();
  const ring = smoothstep(0.06, 0.2, abs(radius.sub(0.62))).oneMinus();
  const hot = float(1).div(radius.mul(radius).mul(9).add(1));
  const lens = disc.mul(hot.mul(2.6).add(ring.mul(1.1)).add(0.3)).mul(uv().x.greaterThan(1).select(1, 0));
  const spread = lens.add(0.015).mul(mix(1, 0.4, abs(night)));
  return select(code.equal(3).or(code.equal(6)), spread, base);
}

/** Scatter the bulb through a fluted cover before the existing HDR bloom pass. */
function diffuser(beams: readonly { intensity: number }[], cosine: Node<"float">) {
  const left = uniform(0).onRenderUpdate(() => Number(beams[0]!.intensity > 0));
  const right = uniform(0).onRenderUpdate(() => Number(beams[1]!.intensity > 0));
  const lit = select(positionLocal.x.lessThan(0), left, right);
  const p = uv().sub(0.5).mul(vec2(2.35, 2));
  const radius = p.dot(p);
  const core = float(1).div(radius.mul(10).add(1));
  const edge = smoothstep(0.62, 1.18, max(abs(p.x).mul(0.85), abs(p.y))).oneMinus();
  const ribs = fluting(14);
  const spread = core.mul(26).add(0.75).mul(edge).add(0.18);
  return vec3(1, 0.86, 0.67).mul(spread).mul(ribs).mul(cosine.pow(4)).mul(lit);
}

function cabinOpacity(cosine: Node<"float">) {
  const front = select(
    positionLocal.z.lessThan(0),
    smoothstep(0, 0.12, normalLocal.z.sub(abs(normalLocal.x))),
    float(0),
  );
  return smoothstep(0.38, 0.63, abs(positionLocal.x))
    .mul(float(0.085).add(float(1).sub(cosine).pow(2).mul(0.18)))
    .mul(float(1).sub(front));
}

export function panePalette(
  palette: PaletteNodes,
  names: string[],
  beams: readonly { intensity: number }[],
  rear?: RearView,
) {
  const material = new PaneMaterial({
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    metalness: 0,
  });
  const { part, hurt, tint, finish } = common(palette, material);
  const inside = part.x.equal(names.indexOf("glass_inside"));
  const outside = part.x.equal(names.indexOf("glass"));
  const seated = uniform(false).onRenderUpdate(() => rear?.seated.value ?? false);
  const windscreen = positionLocal.z.lessThan(0).and(abs(normalLocal.z).greaterThan(abs(normalLocal.x)));
  const hidden = seated.and(windscreen).and(inside.or(outside));
  material.inside = inside;
  material.outside = outside;
  material.hidden = hidden;
  material.finish = finish;
  const opacity = select(hidden, float(0), finish.x);
  const crack = fleetDamage(positionLocal, hurt.xyz) as Node<"vec4">;
  const damage = crack.y.mul(smoothstep(0.05, 0.4, hurt.z));
  const cosine = abs(normalView.dot(positionViewDirection)).clamp(0, 1);
  const lens = names.indexOf("lens_diffuser");
  if (lens >= 0) {
    material.emissiveNode = select(part.x.equal(lens), diffuser(beams, cosine).mul(hurt.z.oneMinus()), vec3(0));
  }
  const tintAmount = max(smoothstep(0.55, 0.85, abs(normalLocal.x)), smoothstep(0.25, 0.95, positionLocal.z));
  const glint = mix(mix(float(0.22), float(0.085), tintAmount), float(1), float(1).sub(cosine).pow(3));
  const glassOpacity = select(
    outside.and(opacity.greaterThan(0)),
    mix(opacity, float(0.42), tintAmount.mul(float(1).sub(hurt.z))),
    opacity,
  );
  const cabinAlpha = cabinOpacity(cosine);
  const alpha = mix(glassOpacity, float(0.85), damage).add(select(inside.and(hidden.not()), cabinAlpha, float(0)));
  material.colorNode = mix(
    tint.rgb.mul(select(inside.or(outside), float(0.035), float(1))),
    vec3(0.7, 0.76, 0.76),
    damage,
  );
  material.opacityNode = select(outside.and(opacity.greaterThan(0)), alpha.add(float(1).sub(alpha).mul(glint)), alpha);
  material.metalnessNode = float(0);
  return material;
}
