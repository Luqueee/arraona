import { abs, cos, float, floor, fract, fwidth, mix, select, smoothstep, step, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector3 = Node<"vec3">;

function hash11(value: Scalar) {
  const p = fract(value.mul(0.1031));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
}

function hash31(value: Vector3) {
  const p = fract(value.mul(0.1031));
  const q = p.add(p.dot(p.zyx.add(31.32)));
  return fract(q.x.add(q.y).mul(q.z));
}

function shelves(g: Vector2, use: Scalar, seed: Scalar, lighting: { warmth: Scalar; soft: Scalar }) {
  const { warmth, soft } = lighting;
  const size = vec2(mix(float(0.09), float(0.2), fract(use.mul(17))), 0.36);
  const id = floor(g.div(size));
  const f = fract(g.div(size));
  const r = hash31(vec3(id, seed));
  const tone = cos(
    fract(r.mul(5))
      .mul(0.35)
      .add(fract(use.mul(29)))
      .add(vec3(0, 0.2, 0.42))
      .mul(6.283),
  )
    .mul(0.5)
    .add(0.5);
  const goods = mix(vec3(tone.dot(vec3(0.33))), tone, 0.38).mul(mix(float(0.5), float(1), r));
  const item = smoothstep(0.04, 0.1, f.x)
    .mul(smoothstep(0.9, 0.98, f.x).oneMinus())
    .mul(step(0.06, f.y))
    .mul(step(f.y, fract(r.mul(7)).mul(0.4).add(0.45)));
  const board = mix(vec3(0.5, 0.36, 0.22), vec3(0.6), step(0.5, warmth));
  const inRun = fract(g.x.div(1.4));
  const edge = step(abs(inRun.sub(0.5)), 0.5).mul(step(0.485, abs(inRun.sub(0.5))));
  return mix(mix(board.mul(0.45), goods, mix(float(0.5), item, soft)), board, soft.mul(step(f.y, 0.06).max(edge)));
}

/** Shelves, pictures and panelled bars on shop interior walls. */
export function shopPaint(g: Vector2, base: Vector3, seed: Scalar, warmth: Scalar) {
  const fitting = hash11(seed.mul(1.9).add(6.7));
  const use = hash31(vec3(floor(g.x.div(1.4)), seed, 3));
  const soft = smoothstep(0.02, 0.09, fwidth(g.x)).oneMinus();
  const wood = mix(vec3(0.33, 0.19, 0.1), vec3(0.16, 0.2, 0.2), step(0.86, fitting))
    .mul(float(1).sub(soft.mul(0.5).mul(step(abs(fract(g.x.div(0.35)).sub(0.5)), 0.03))))
    .mul(mix(float(1), float(1.7), step(1.08, g.y)));
  const inRun = fract(g.x.div(1.4));
  const f = abs(vec2(inRun.sub(0.5), g.y.sub(1.55).div(1.4)));
  const picture = mix(base, vec3(0.3, 0.28, 0.25).mul(use.add(0.6)), step(f.x, 0.26).mul(step(f.y, 0.28)));
  const shelfLimit = select(
    fitting.lessThan(0.45),
    float(0.75),
    select(fitting.greaterThan(0.72), float(0), float(0.2)),
  );
  const pictureLimit = select(fitting.lessThan(0.45), float(0.85), float(0.4));
  return select(
    fitting.greaterThan(0.72).and(g.y.lessThan(1.15)),
    wood,
    select(
      use.lessThan(shelfLimit).and(g.y.lessThan(2.15)),
      shelves(g, use, seed, { warmth, soft }),
      select(use.greaterThan(pictureLimit), picture, base),
    ),
  );
}
