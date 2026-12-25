import { DoubleSide } from "three";
import {
  abs,
  attribute,
  float,
  floor,
  fract,
  mix,
  normalMap,
  normalView,
  positionLocal,
  positionViewDirection,
  screenCoordinate,
  select,
  sin,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { MeshStandardNodeMaterial } from "three/webgpu";

import { ATLAS, LEAF_LAYER, PRINT_LAYER, SHRUB_LAYER, type Surfaces } from "../textures";
import type { PropUniforms } from "./shared";

function commonNodes(shared: PropUniforms) {
  const state = attribute("iState", "vec3");
  const tint = attribute("iTint", "vec3");
  const night = uniform(0).onRenderUpdate(() => shared.uNight.value);
  const time = uniform(0).onRenderUpdate(() => shared.uTime.value);
  const noise = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
  const visible = select(
    state.x.greaterThanEqual(0),
    noise.lessThan(state.x),
    noise.greaterThanEqual(state.x.negate()),
  );
  const fade = select(visible, float(1), float(0));
  return { state, tint, night, time, fade };
}

type CommonNodes = ReturnType<typeof commonNodes>;

function treeMaterial(trees: Surfaces, { state, tint, time, fade }: CommonNodes) {
  const treeData = attribute("_data", "vec4");
  const treeLayer = floor(treeData.x.add(0.5));
  const leaf = treeLayer.greaterThanEqual(LEAF_LAYER);
  const treeColor = texture(trees.color, uv()).depth(treeLayer);
  const treeNormal = texture(trees.normal, uv()).depth(treeLayer);
  const tree = new MeshStandardNodeMaterial({
    side: DoubleSide,
    roughness: 0.8,
    alphaTest: 0.15,
    alphaToCoverage: true,
  });
  const phase = state.y.mul(6.2832);
  const bend = sin(time.mul(1.7).add(phase).add(positionLocal.x.mul(1.3)))
    .mul(treeData.w.div(255))
    .mul(0.055);
  const flutter = sin(time.mul(5.3).add(positionLocal.dot(vec3(7, 5, 9))))
    .mul(treeData.z.div(255))
    .mul(0.016);
  const sway = sin(time.mul(1.05).add(phase)).mul(0.5).add(0.5).mul(positionLocal.y.max(0).pow(2)).mul(0.0005);
  tree.positionNode = positionLocal.add(vec3(bend.add(flutter).add(sway.mul(0.8)), flutter.mul(0.5), sway.mul(0.6)));
  tree.colorNode = treeColor.rgb
    .mul(tint)
    .mul(mix(float(1), treeData.y.div(255), select(leaf, float(0.85), float(0.5))));
  tree.opacityNode = select(leaf, treeColor.a, float(1)).mul(fade);
  tree.normalNode = normalMap(treeNormal.rgb);
  return tree;
}

function cardMaterial(cards: Surfaces, { state, tint, fade }: CommonNodes) {
  const plane = floor(uv().x.mul(0.5).add(0.01));
  const cardCell = state.z.add(plane.mod(2));
  const origin = vec2(cardCell.mod(ATLAS.columns), floor(cardCell.div(ATLAS.columns)));
  const atlasUv = origin.add(vec2(uv().x.sub(plane.mul(2)), float(1).sub(uv().y))).div(vec2(ATLAS.columns, ATLAS.rows));
  const cardColor = texture(cards.color, atlasUv).depth(float(0));
  const cardNormal = texture(cards.normal, atlasUv).depth(float(0));
  const billboard = new MeshStandardNodeMaterial({ side: DoubleSide, roughness: 0.75, alphaTest: 0.4 });
  billboard.colorNode = cardColor.rgb.mul(tint);
  billboard.opacityNode = cardColor.a.mul(fade);
  billboard.normalNode = normalMap(cardNormal.rgb);
  return billboard;
}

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
  const item = new MeshStandardNodeMaterial({ side: DoubleSide, alphaTest: 0.42 });
  item.positionNode = select(
    kind.z.greaterThan(0.5).and(abs(kind.z.sub(1).sub(state.z)).greaterThan(0.5)),
    vec3(0),
    positionLocal,
  );
  item.colorNode = itemColor.rgb.mul(mix(paint.rgb.pow(2.2), tint, paint.a));
  item.opacityNode = select(shrub, itemColor.a, float(1)).mul(fade);
  item.normalNode = normalMap(itemNormal.rgb);
  item.roughnessNode = response.x
    .add(float(0.75).sub(itemColor.g).mul(0.35))
    .clamp(select(shrub, float(0.7), float(0.05)), 1);
  item.metalnessNode = response.y;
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
  item.emissiveNode = select(
    kind.y.greaterThan(0.5).and(state.y.greaterThanEqual(0)),
    select(kind.y.lessThan(1.5), street, select(abs(kind.y.sub(5)).lessThan(0.5), poster, active)),
    vec3(0),
  );
  return item;
}

/** Node materials for instanced tree, billboard and furniture surface arrays. */
export function createWebGPUPropMaterials(trees: Surfaces, cards: Surfaces, furniture: Surfaces, shared: PropUniforms) {
  const nodes = commonNodes(shared);
  const tree = treeMaterial(trees, nodes);
  const billboard = cardMaterial(cards, nodes);
  const item = furnitureMaterial(furniture, nodes);
  return {
    tree: { lit: tree, depth: tree.clone() },
    cards: { lit: billboard, depth: billboard.clone() },
    furniture: { lit: item, depth: item.clone() },
  };
}
