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
  const coreCell = abs(positionLocal.xy.mul(vec2(7, 10)).add(0.5).fract().sub(0.5));
  const facing = clamp(normalView.dot(positionViewDirection), 0, 1);
  const core = float(1)
    .sub(smoothstep(0.12, 0.54, length(coreCell)))
    .mul(mix(0.12, 1, facing.mul(facing)));
  const optical = select(
    part.w.greaterThan(0).and(optics.greaterThan(0).or(part.w.equal(3))),
    float(1).add(abs(optics).mul(part.w).mul(core)),
    float(1),
  );
  const mask = select(finish.y.lessThan(-1.5), color, pageColor);
  const backlight = uniform(0).onRenderUpdate(() => palette.backlight.value);
  material.emissiveNode = glow.rgb
    .mul(mask)
    .mul(float(1).sub(hurt.z))
    .mul(optical)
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

export function panePalette(palette: PaletteNodes, names: string[], rear?: RearView) {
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
  const tintAmount = max(smoothstep(0.55, 0.85, abs(normalLocal.x)), smoothstep(0.25, 0.95, positionLocal.z));
  const glint = mix(mix(float(0.22), float(0.085), tintAmount), float(1), float(1).sub(cosine).pow(3));
  const glassOpacity = select(
    outside.and(opacity.greaterThan(0)),
    mix(opacity, float(0.42), tintAmount.mul(float(1).sub(hurt.z))),
    opacity,
  );
  const front = select(
    positionLocal.z.lessThan(0),
    smoothstep(0, 0.12, normalLocal.z.sub(abs(normalLocal.x))),
    float(0),
  );
  const cabinAlpha = smoothstep(0.38, 0.63, abs(positionLocal.x))
    .mul(float(0.085).add(float(1).sub(cosine).pow(2).mul(0.18)))
    .mul(float(1).sub(front));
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
