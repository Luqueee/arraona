import { DoubleSide } from "three";
import {
  abs,
  attribute,
  float,
  floor,
  fract,
  mix,
  faceDirection,
  normalView,
  normalViewGeometry,
  positionView,
  positionLocal,
  positionViewDirection,
  screenCoordinate,
  select,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { FABRIC_LAYER, PRINT_LAYER, SHRUB_LAYER, type Surfaces } from "../textures";
import { createBillboardNodeMaterial } from "./billboard-nodes";
import type { PropUniforms } from "./shared";
import { surfaceNormal } from "./tangent-nodes";
import { ThinMaterial } from "./thin-material";
import { createTreeNodeMaterial } from "./tree-nodes";

function commonNodes(shared: PropUniforms) {
  const state = attribute("iState", "vec3");
  const tint = attribute("iTint", "vec3");
  const night = uniform(0).onRenderUpdate(() => shared.uNight.value);
  const noise = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
  const visible = select(
    state.x.greaterThanEqual(0),
    noise.lessThan(state.x),
    noise.greaterThanEqual(state.x.negate()),
  );
  const fade = select(visible, float(1), float(0));
  return { state, tint, night, fade, noise };
}

type CommonNodes = ReturnType<typeof commonNodes>;

function furnitureMaterial(furniture: Surfaces, { state, tint, night, fade }: CommonNodes) {
  const kind = attribute("_kind", "vec4");
  const paint = attribute("_tint", "vec4");
  const response = attribute("_surf", "vec4");
  const layer = floor(kind.x.add(0.5));
  const printOffset = vec2(state.z.mod(4).div(8), floor(state.z.div(4)).div(42));
  const itemUv = select(layer.equal(PRINT_LAYER).and(uv().x.greaterThan(0.5)), uv().add(printOffset), uv());
  const itemColor = texture(furniture.color, itemUv).depth(layer);
  const itemNormal = texture(furniture.normal, itemUv).depth(layer);
  const shrub = layer.equal(SHRUB_LAYER);
  const item = new ThinMaterial({ side: DoubleSide, alphaTest: 0.42 });
  item.positionNode = select(
    kind.z.greaterThan(0.5).and(abs(kind.z.sub(1).sub(state.z)).greaterThan(0.5)),
    vec3(0),
    positionLocal,
  );
  const color = itemColor.rgb.mul(mix(paint.rgb.pow(2.2), tint, paint.a));
  item.colorNode = color;
  item.transmitted = select(
    shrub,
    color.mul(vec3(0.52, 0.56, 0.26)).mul(mix(float(0.7), float(1), itemColor.g)),
    select(layer.equal(FABRIC_LAYER), color.mul(paint.a).mul(0.8), vec3(0)),
  );
  const opacity = select(shrub, itemColor.a, float(1)).mul(fade);
  item.opacityNode = opacity;
  item.maskShadowNode = opacity.greaterThanEqual(0.42);
  const baseNormal = select(shrub.or(faceDirection.greaterThan(0)), normalViewGeometry, normalViewGeometry.negate());
  item.normalNode = surfaceNormal(positionView, baseNormal, itemUv, itemNormal.rgb.mul(2).sub(1));
  item.roughnessNode = response.x
    .add(float(0.75).sub(itemColor.g).mul(0.35))
    .clamp(select(shrub, float(0.7), float(0.05)), 1);
  item.metalnessNode = response.y;
  item.emissiveNode = furnitureGlow(kind, state, night, itemColor);
  return item;
}

function furnitureGlow(kind: Node<"vec4">, state: Node<"vec3">, night: Node<"float">, itemColor: Node<"vec4">) {
  const layer = floor(kind.x.add(0.5));
  const walk = select(state.y.lessThan(2.5), float(7), float(6));
  const lit = abs(kind.y.sub(state.y))
    .lessThan(0.5)
    .or(abs(kind.y.sub(walk)).lessThan(0.5));
  const facing = normalView.dot(positionViewDirection).saturate();
  const intensity = mix(float(1), facing.mul(facing).mul(0.82).add(0.22), night);
  const green = vec3(0.03, 0.9, 0.42);
  const signal = select(
    kind.y.lessThan(2.5),
    vec3(1, 0.03, 0.012).mul(3.6),
    select(
      kind.y.lessThan(3.5),
      vec3(1, 0.33, 0.015).mul(3.6),
      select(kind.y.lessThan(4.5), green.mul(3), select(kind.y.greaterThan(6.5), green, vec3(1, 0.04, 0.015)).mul(2.4)),
    ),
  );
  // Street lights follow the clock, not the current traffic signal phase.
  const street = vec3(1, 0.68, 0.36).mul(night).mul(facing.mul(8).add(10));
  const poster = select(layer.equal(PRINT_LAYER), itemColor.rgb.mul(0.45).mul(night), vec3(0));
  const active = select(lit, signal.mul(intensity), vec3(0));
  return select(
    kind.y.greaterThan(0.5).and(state.y.greaterThanEqual(0)),
    select(kind.y.lessThan(1.5), street, select(abs(kind.y.sub(5)).lessThan(0.5), poster, active)),
    vec3(0),
  );
}

/** Node materials for instanced tree, billboard and furniture surface arrays. */
export function createWebGPUPropMaterials(trees: Surfaces, cards: Surfaces, furniture: Surfaces, shared: PropUniforms) {
  const nodes = commonNodes(shared);
  const tree = createTreeNodeMaterial(trees, shared, nodes.fade);
  const billboard = createBillboardNodeMaterial(cards, nodes.fade, nodes.noise);
  const item = furnitureMaterial(furniture, nodes);
  return {
    tree: { lit: tree, depth: createTreeNodeMaterial(trees, shared, nodes.fade) },
    cards: { lit: billboard, depth: createBillboardNodeMaterial(cards, nodes.fade, nodes.noise) },
    furniture: { lit: item, depth: furnitureMaterial(furniture, nodes) },
  };
}
