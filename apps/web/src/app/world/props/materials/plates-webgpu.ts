import {
  abs,
  attribute,
  float,
  floor,
  fract,
  length,
  max,
  min,
  nodeObject,
  referenceAttribute,
  screenCoordinate,
  select,
  texture,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { PLATE_CLEARANCE, PLATE_GAP } from "@arraona/engine";

import type { PlateSheet } from "../../../signs/plate-art";
import { PlateMaterial } from "./plate-material";
import type { PropUniforms } from "./shared";

function plateGeometry(sheet: PlateSheet) {
  const state = attribute("iState", "vec3");
  const position = attribute("position", "vec3");
  const numbers = floor(attribute("iTint", "vec3").add(0.5));
  const part = attribute("aPart", "vec2");
  const sizes = uniformArray<"vec4">(sheet.sizes, "vec4");
  const cells = uniformArray<"vec4">(sheet.cells, "vec4");
  const one = sizes.element(numbers.x);
  const two = sizes.element(numbers.y);
  const three = sizes.element(numbers.z);
  const third = select(numbers.z.greaterThan(0), three.y.add(PLATE_GAP), float(0));
  const second = select(numbers.y.greaterThan(0), two.y.add(PLATE_GAP), float(0));
  const middle = select(
    part.x.lessThan(0.5),
    third.add(second).add(one.y.mul(0.5)),
    select(part.x.lessThan(1.5), third.add(two.y.mul(0.5)), three.y.mul(0.5)),
  ).add(PLATE_CLEARANCE);
  const number = select(part.x.lessThan(0.5), numbers.x, select(part.x.lessThan(1.5), numbers.y, numbers.z));
  const size = sizes.element(number);
  const cell = cells.element(number);
  const arm = part.x.greaterThan(2.5);
  const side = select(state.z.lessThan(0.5), float(0), select(state.z.lessThan(1.5), float(-1), float(1)));
  const spot = position.xy.mul(size.xy);
  const platePosition = vec3(spot.x, middle.add(spot.y), -0.08);
  const armPosition = vec3(
    side.mul(position.x).mul(0.42),
    third.add(second).add(one.y.mul(0.5)).add(PLATE_CLEARANCE).add(position.y.mul(0.018)),
    position.z.mul(0.018),
  );
  const sheetUv = cell.xy.add(cell.zw.mul(vec2(0.5).sub(position.xy)));
  const paper = texture(sheet.texture, sheetUv);
  const beyond = plateShape(spot, size);
  const front = part.y.greaterThan(0.5).and(arm.not());
  return { state, arm, side, armPosition, platePosition, paper, beyond, front };
}

function plateShape(spot: Node<"vec2">, size: Node<"vec4">) {
  const half = size.xy.mul(0.5);
  const p = abs(spot);
  const q = p.sub(half).add(0.03);
  const rectangle = length(max(q, vec2(0)))
    .add(min(max(q.x, q.y), 0))
    .sub(0.03);
  const circle = length(p).sub(half.x);
  const octagon = max(max(p.x, p.y), p.x.add(p.y).mul(0.70711)).sub(half.x);
  const y = select(size.z.lessThan(2.5), spot.y, spot.y.negate());
  const slope = vec2(size.y, half.x).normalize();
  const d = vec2(y.negate().sub(half.y), vec2(p.x, y.sub(half.y)).dot(slope)).add(0.035);
  const corner = min(
    length(vec2(p.x.sub(half.x).add(0.061), y.add(half.y).sub(0.035))),
    length(vec2(p.x, y.sub(half.y).add(0.074))),
  );
  const roundedCorner = p.x
    .greaterThan(half.x.sub(0.061))
    .or(y.greaterThan(half.y.sub(0.074)))
    .and(max(d.x, d.y).greaterThan(0));
  const triangle = max(max(d.x, d.y).sub(0.035), select(roundedCorner, corner.sub(0.036), float(-1)));
  return select(
    size.z.lessThan(0.5),
    rectangle,
    select(size.z.lessThan(1.5), circle, select(size.z.greaterThan(3.5), octagon, triangle)),
  );
}

/** Size, arrange and paint the three traffic plates from their instance codes. */
export function createWebGPUPlateMaterials(sheet: PlateSheet, shared: PropUniforms) {
  const { state, arm, side, armPosition, platePosition, paper, beyond, front } = plateGeometry(sheet);
  const night = uniform(0).onRenderUpdate(() => shared.uNight.value);
  const noise = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
  const visible = select(
    state.x.greaterThanEqual(0),
    noise.lessThan(state.x),
    noise.greaterThanEqual(state.x.negate()),
  );
  const material = new PlateMaterial({ roughness: 0.5, metalness: 0.55, alphaTest: 0.5 });
  material.positionNode = instancePosition(select(arm, select(side.equal(0), vec3(0), armPosition), platePosition));
  material.colorNode = select(front, paper.rgb, vec3(0.29, 0.3, 0.31));
  const shown = visible.and(arm.or(beyond.lessThanEqual(0)));
  material.opacityNode = select(shown, float(1), float(0));
  material.maskShadowNode = shown;
  material.sheeting = select(front, paper.rgb.mul(night).mul(0.9), vec3(0));
  material.roughnessNode = select(front, float(0.42), float(0.5));
  material.metalnessNode = select(front, float(0), float(0.55));
  return { lit: material, depth: createPlateDepth(sheet) };
}

function instancePosition(position: Node<"vec3">) {
  const matrix = nodeObject(referenceAttribute("instanceMatrix", "mat4")) as unknown as Node<"mat4">;
  return matrix.mul(vec4(position, 1)).xyz;
}

function createPlateDepth(sheet: PlateSheet) {
  const { state, arm, side, armPosition, platePosition, beyond } = plateGeometry(sheet);
  const noise = fract(fract(screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715))).mul(52.9829189));
  const visible = select(
    state.x.greaterThanEqual(0),
    noise.lessThan(state.x),
    noise.greaterThanEqual(state.x.negate()),
  );
  const shown = visible.and(arm.or(beyond.lessThanEqual(0)));
  const depth = new PlateMaterial({ alphaTest: 0.5 });
  depth.positionNode = instancePosition(select(arm, select(side.equal(0), vec3(0), armPosition), platePosition));
  depth.opacityNode = select(shown, float(1), float(0));
  depth.maskShadowNode = shown;
  depth.sheeting = vec3(0);
  return depth;
}
