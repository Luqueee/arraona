import { abs, float, fract, length, mix, select, sin, smoothstep, step, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

import { shopPaint } from "./shop";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

interface RoomInput {
  point: Vector2;
  slope: Vector2;
  depth: Scalar;
  seed: Scalar;
  lampSeed: Scalar;
  cell: Vector4;
  opening: Vector4;
  misc: Vector4;
  night: Scalar;
}

function hash11(value: Scalar) {
  const p = fract(value.mul(0.1031));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
}

function roomHit(input: RoomInput, warmth: Scalar) {
  const { point, slope, depth, cell, opening, seed } = input;
  const shop = opening.w.equal(4);
  const roomFloor = select(shop, float(0), opening.x.mul(-0.001).sub(0.1));
  const roomTop = cell.w.add(select(shop, float(0.25), float(0.35)));
  const side = select(shop, cell.x.mul(0.5), cell.z.mul(0.5).add(0.9));
  const tx = select(slope.x.greaterThan(0), side.sub(point.x), side.add(point.x)).div(abs(slope.x).max(0.001));
  const ty = select(slope.y.greaterThan(0), roomTop.sub(point.y), point.y.sub(roomFloor)).div(abs(slope.y).max(0.001));
  const roomDepth = select(shop, float(4.5), select(opening.w.equal(3).or(opening.w.equal(8)), float(4), float(3.4)));
  const t = tx.min(ty).min(depth.add(roomDepth)).max(depth);
  const hit = vec3(point.add(slope.mul(t)), t);
  const fall = t
    .sub(depth)
    .mul(select(shop, float(-0.22), float(-0.5)))
    .exp();
  const wall = mix(vec3(0.55, 0.5, 0.42), vec3(0.42, 0.45, 0.46), warmth);
  const fittingCoordinates = vec2(select(t.equal(tx), hit.z, hit.x), hit.y.sub(roomFloor));
  const paint = select(
    t.equal(ty),
    select(slope.y.greaterThan(0), vec3(0.62), vec3(0.3, 0.2, 0.13)),
    select(shop, shopPaint(fittingCoordinates, wall, seed, warmth), wall),
  );
  const glow = select(
    shop,
    smoothstep(0, 1, hit.y.sub(roomFloor).div(roomTop.sub(roomFloor)))
      .mul(0.45)
      .add(0.55),
    length(hit.sub(vec3(0, roomTop, depth.add(1.6))))
      .mul(-0.55)
      .exp()
      .mul(0.55)
      .add(0.45),
  );
  return { hit, paint, fall, glow, shop };
}

function curtain(input: RoomInput, warmth: Scalar) {
  const { point, slope, depth, seed, cell, opening } = input;
  const c = point.add(slope.mul(depth.add(0.14)));
  const hw = cell.z.mul(0.5);
  const kind = hash11(seed.mul(5.7).add(2.3));
  const side = smoothstep(0, 0.02, abs(c.x).sub(hw.mul(mix(float(0.3), float(0.72), warmth))));
  const cover = select(
    kind.lessThan(0.28),
    float(0),
    select(
      kind.lessThan(0.62),
      side,
      select(kind.lessThan(0.86), float(1), smoothstep(0, 0.02, cell.w.mul(0.55).sub(c.y))),
    ),
  );
  const enabled = opening.w
    .notEqual(4)
    .and(opening.w.lessThan(10.5))
    .and(abs(c.x).lessThan(hw.add(0.2)));
  const folds = sin(c.x.mul(46).add(sin(c.x.mul(13).add(seed)).mul(1.8)))
    .mul(0.5)
    .add(0.5);
  const cloth = mix(vec3(0.72, 0.69, 0.62), vec3(0.55, 0.42, 0.3), step(0.8, warmth));
  return { cover: select(enabled, cover, float(0)), folds, cloth };
}

/** Traces the room and curtains visible behind a facade pane. */
export function interior(input: RoomInput) {
  const warmth = hash11(input.lampSeed.mul(3.1).add(9.2));
  const lamp = mix(vec3(1, 0.56, 0.24), vec3(1, 0.78, 0.52), warmth);
  const on = select(
    input.opening.w.equal(4),
    step(3, input.misc.w.mul(0.5).floor().mod(5)).oneMinus(),
    step(hash11(input.lampSeed.mul(7.3).add(1.7)), 0.34),
  );
  const room = roomHit(input, warmth);
  const drape = curtain(input, warmth);
  const roomColor = room.paint.mul(room.fall).mul(select(room.shop, float(0.55), float(0.32)));
  const clothColor = drape.cloth.mul(drape.folds.mul(0.3).add(0.42));
  const strength = select(room.shop, mix(float(0.1), float(0.32), input.night), input.night.mul(0.34));
  const roomEmission = lamp.mul(room.paint).mul(room.glow).mul(on).mul(strength);
  const clothEmission = lamp.mul(drape.cloth).mul(drape.folds.mul(0.14).add(0.14)).mul(on).mul(input.night);
  return {
    color: mix(roomColor, clothColor, drape.cover),
    emission: mix(roomEmission, clothEmission, drape.cover),
    ao: mix(select(room.shop, float(0.5), float(0.36)), float(0.62), drape.cover),
  };
}
