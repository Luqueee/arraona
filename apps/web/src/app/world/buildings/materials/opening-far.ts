import { float, floor, fract, mix, select, step, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

function hash11(value: Scalar) {
  const p = fract(value.mul(0.1031));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
}

function hash31(value: Node<"vec3">) {
  const p = fract(value.mul(0.1031));
  const q = p.add(p.dot(p.zyx.add(31.32)));
  return fract(q.x.add(q.y).mul(q.z));
}

export function windowLighting(
  cellId: Vector2,
  misc: Vector4,
  options: {
    sash: Scalar;
    visible: Node<"bool">;
    shop: Node<"bool">;
    isShutter: Node<"bool">;
    reveal: Node<"bool">;
    night: Scalar;
  },
) {
  const { sash, visible, shop, isShutter, reveal, night } = options;
  const lampSeed = hash31(vec3(floor(cellId.x.mul(0.5)), cellId.y, misc.w.mul(0.37)))
    .mul(91)
    .add(1);
  const roomLamp = step(hash11(lampSeed.mul(7.3).add(1.7)), 0.34);
  const shopLamp = step(3, floor(misc.w.mul(0.5)).mod(5)).oneMinus();
  const lamp = select(shop, shopLamp, roomLamp)
    .mul(sash.oneMinus())
    .mul(select(visible, float(1), float(0)));
  const lampColor = mix(vec3(1, 0.56, 0.24), vec3(1, 0.78, 0.52), hash11(lampSeed.mul(3.1).add(9.2)));
  const farEmission = lampColor.mul(lamp).mul(select(shop, mix(float(0.045), float(0.18), night), night.mul(0.14)));
  return {
    farEmission,
    roughness: select(visible, mix(float(0.08), float(0.5), sash), float(0.85)),
    ao: select(isShutter, float(0.92), select(reveal, float(0.68), mix(float(0.42), float(0.75), sash))),
  };
}

export function farGlazing(type: Scalar, seed: Scalar, frame: Vector4, sash: Scalar) {
  const shop = type.equal(4);
  const kind = hash11(seed.mul(5.7).add(2.3));
  const curtain = select(
    shop.or(type.greaterThan(10)),
    float(0),
    select(
      kind.lessThan(0.28),
      float(0),
      select(kind.lessThan(0.62), float(0.45), select(kind.lessThan(0.86), float(1), float(0.55))),
    ),
  );
  const pane = mix(select(shop, vec3(0.09, 0.08, 0.065), vec3(0.045, 0.043, 0.04)), vec3(0.36, 0.345, 0.31), curtain);
  const glazing = mix(pane, frame.rgb.pow(2.2), sash);
  return { shop, glazing };
}
