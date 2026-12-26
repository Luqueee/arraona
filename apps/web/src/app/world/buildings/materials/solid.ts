import { DoubleSide } from "three";
import {
  abs,
  attribute,
  clamp,
  float,
  floor,
  fract,
  fwidth,
  mix,
  normalMap,
  positionView,
  positionWorld,
  select,
  sin,
  smoothstep,
  step,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

import type { BuildingTextures } from "../textures";

function curtainSurface(solidLayer: Node<"float">, color: Node<"vec3">) {
  const p = uv();
  const gridX = p.x.div(1.32);
  const stagger = select(
    p.x.lessThan(4.4).or(p.x.greaterThan(13.2)),
    float(0),
    select(p.x.lessThan(8.8), float(0.21), float(-0.13)),
  );
  const gridY = p.y
    .sub(6)
    .div(3.08)
    .add(select(solidLayer.equal(249).and(p.y.greaterThan(32)), stagger, float(0)));
  const widthX = fwidth(gridX).max(0.0001);
  const widthY = fwidth(gridY).max(0.0001);
  const jointX = clamp(
    float(0.019)
      .sub(abs(fract(gridX.add(0.5)).sub(0.5)))
      .div(widthX)
      .add(0.5),
    0,
    1,
  );
  const jointY = clamp(
    float(0.009)
      .sub(abs(fract(gridY.add(0.5)).sub(0.5)))
      .div(widthY)
      .add(0.5),
    0,
    1,
  );
  let window = smoothstep(float(0.24).sub(widthY), float(0.24).add(widthY), abs(fract(gridY).sub(0.5)));
  window = select(solidLayer.equal(248).or(p.y.greaterThan(67.8)).or(p.y.lessThan(10)), float(1), window);
  const topWindow = p.x
    .lessThan(4.4)
    .or(p.x.greaterThan(8.8).and(p.x.lessThan(13.2)))
    .and(p.y.lessThan(66.8));
  window = select(solidLayer.equal(249).and(p.y.greaterThan(62.5)), select(topWindow, float(1), float(0.13)), window);
  const room = fract(sin(floor(gridX).mul(13.31).add(floor(gridY).mul(78.17))).mul(4321));
  const curtain = mix(vec3(0.46, 0.51, 0.56), color.mul(room.mul(0.14).add(0.91)), window).mul(
    float(1).sub(jointX.max(jointY).mul(0.52)),
  );
  return { curtain, window, room, jointX };
}

interface SolidSurface {
  solidLayer: Node<"float">;
  sign: Node<"vec4">;
  curtain: Node<"vec3">;
  fan: Node<"vec3">;
  color: Node<"vec3">;
  stripe: Node<"float">;
  base: Node<"vec3">;
  solidNormal: Node<"vec4">;
  isCurtain: Node<"bool">;
  window: Node<"float">;
  nightNode: Node<"float">;
  room: Node<"float">;
  jointX: Node<"float">;
}

function solidColorNode(solid: MeshStandardNodeMaterial, surface: SolidSurface) {
  const { solidLayer, sign, isCurtain, curtain, fan, color, stripe, base } = surface;
  solid.colorNode = select(
    solidLayer.equal(254),
    sign.rgb.mul(0.9),
    select(
      isCurtain,
      curtain,
      select(
        solidLayer.equal(252),
        fan,
        select(solidLayer.equal(251), mix(color, vec3(0.72, 0.68, 0.58), stripe), base),
      ),
    ),
  );
}

function solidFinish(solid: MeshStandardNodeMaterial, surface: SolidSurface) {
  const { solidLayer, solidNormal, isCurtain, window, sign, nightNode, room, jointX } = surface;
  // The blue channel stores roughness, not the tangent-space normal's Z component.
  solid.normalNode = normalMap(select(solidLayer.lessThan(9), vec3(solidNormal.rg, 1), vec3(0.5, 0.5, 1)));
  solid.roughnessNode = select(
    solidLayer.lessThan(9),
    clamp(solidNormal.b, 0.4, 1),
    select(
      solidLayer.equal(254),
      float(0.45),
      select(
        solidLayer.equal(253),
        float(0.55),
        select(
          solidLayer.equal(252),
          float(0.5),
          select(
            solidLayer.equal(251),
            float(0.95),
            select(isCurtain, mix(float(0.42), float(0.16), window), float(0.8)),
          ),
        ),
      ),
    ),
  );
  solid.metalnessNode = select(
    solidLayer.equal(253),
    float(0.2),
    select(isCurtain, mix(float(0.28), float(0.64), window), float(0)),
  );
  solid.emissiveNode = select(
    solidLayer.equal(254),
    sign.rgb.mul(0.9 * 0.05).mul(nightNode),
    select(
      isCurtain,
      vec3(0.56, 0.42, 0.26).mul(nightNode).mul(window).mul(step(0.79, room)).mul(jointX.oneMinus()),
      vec3(0),
    ),
  );
}

function solidPatterns(color: Node<"vec3">) {
  const p = uv();
  const radius = p.sub(vec2(-0.12, 0)).length();
  const radiusWidth = fwidth(radius).max(0.0001);
  const disc = clamp(float(0.2).sub(radius).div(radiusWidth).add(0.5), 0, 1);
  const rings = mix(
    smoothstep(0.25, 0.75, abs(fract(radius.div(0.022)).sub(0.5)).mul(2)),
    float(0.5),
    smoothstep(0.004, 0.014, radiusWidth),
  );
  const fan = color.mul(mix(float(1), rings.mul(0.3).add(0.18), disc));
  const stripeWidth = fwidth(p.x).max(0.0001).div(0.22);
  const band = abs(fract(p.x.div(0.44)).sub(0.5)).mul(2);
  const stripe = mix(
    clamp(band.sub(0.5).div(stripeWidth).add(0.5), 0, 1),
    float(0.5),
    smoothstep(0.6, 1.6, stripeWidth),
  );
  return { fan, stripe };
}

export function solidMaterials(textures: BuildingTextures, scales: number[], nightNode: Node<"float">) {
  const solidColor = attribute("aColor", "vec4");
  const solidLayer = floor(solidColor.a.mul(255).add(0.5));
  let solidScale: Node<"float"> = float(scales[0]!);
  for (let i = 1; i < scales.length; i++) solidScale = select(solidLayer.equal(i), float(scales[i]!), solidScale);
  const solidTex = texture(textures.color, uv().div(solidScale)).depth(clamp(solidLayer, 0, 8));
  const solidNormal = texture(textures.normal, uv().div(solidScale)).depth(clamp(solidLayer, 0, 8));
  const sign = texture(textures.signs, uv().mul(vec2(1, 16 / 18)));
  const solid = new MeshStandardNodeMaterial({
    name: "building-solid",
    roughness: 0.8,
    metalness: 0,
    side: DoubleSide,
  });
  const color = solidColor.rgb.pow(2.2);
  const stainUv = positionWorld.xz.mul(0.11).add(positionWorld.y.mul(0.05));
  const stain = texture(textures.color, stainUv).depth(float(1)).g.mul(2);
  const textured = color
    .mul(mix(vec3(1), solidTex.rgb.mul(2), select(solidLayer.lessThan(2), float(0.8), float(1))))
    .mul(mix(float(1), stain, select(solidLayer.equal(6), float(0.35), float(0.6))));
  const { curtain, window, room, jointX } = curtainSurface(solidLayer, color);
  const isCurtain = solidLayer.greaterThanEqual(248).and(solidLayer.lessThanEqual(250));
  const { fan, stripe } = solidPatterns(color);
  const base = select(solidLayer.lessThan(9), textured, color);
  const surface = {
    solidLayer,
    sign,
    curtain,
    fan,
    color,
    stripe,
    base,
    solidNormal,
    isCurtain,
    window,
    nightNode,
    room,
    jointX,
  };
  solidColorNode(solid, surface);
  solidFinish(solid, surface);
  const detail = solid.clone();
  detail.transparent = true;
  detail.alphaTest = 0.01;
  detail.opacityNode = smoothstep(60, 110, positionView.length()).oneMinus();
  return { solid, detail };
}
