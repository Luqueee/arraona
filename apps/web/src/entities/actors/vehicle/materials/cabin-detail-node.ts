import { Fn, abs, attribute, float, floor, fract, fwidth, length, mix, positionGeometry, select } from "three/tsl";
import { sin, smoothstep, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

/** TSL port of `grainAt` in the damage shader: smooth noise with a direction, -0.5 to 0.5 on each axis. */
const grainCell = Fn(([point]: [Node<"vec3">]) => {
  const p = fract(point.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
  p.addAssign(p.dot(p.yxz.add(33.33)));
  return fract(p.xxy.add(p.yxx).mul(p.zyx)).sub(0.5);
});

const grainAt = Fn(([point]: [Node<"vec3">]) => {
  const i = floor(point);
  const linear = fract(point);
  const f = linear.mul(linear).mul(float(3).sub(linear.mul(2)));
  const along = (y: number, z: number) => mix(grainCell(i.add(vec3(0, y, z))), grainCell(i.add(vec3(1, y, z))), f.x);
  return mix(mix(along(0, 0), along(1, 0), f.y), mix(along(0, 1), along(1, 1), f.y), f.z);
});

/**
 * The relief of untextured trim, as in `SURFACE_DETAIL`: positive palette finishes are grain strengths, and woven or
 * carbon ones also cross strands. Model-space coordinates keep the pattern fixed on moving controls.
 */
export function cabinDetail(finish: Node<"float">) {
  const scale = select(finish.greaterThan(0.8), float(170), select(finish.greaterThan(0.4), float(315), float(440)));
  const cell = positionGeometry.mul(scale);
  const detail = float(1).sub(smoothstep(0.35, 1.25, length(fwidth(cell))));
  const strength = select(finish.greaterThan(0), detail.mul(finish), float(0));

  const woven = finish.greaterThan(0.4).and(finish.lessThan(0.6).or(finish.greaterThan(0.8)));
  const carbon = finish.greaterThan(0.8);
  const thread = vec2(cell.x.add(cell.z.mul(0.35)), cell.y.sub(cell.z));
  const twill = vec2(select(carbon, thread.x.add(thread.y.mul(0.5)), thread.x), thread.y);
  const strand = sin(twill.mul(3.141593));
  const crossing = strand.x.mul(strand.y);
  const grain = grainAt(cell);
  const relief = select(woven, mix(grain, vec3(strand, crossing).mul(0.35), 0.7), grain);
  const weaveShade = select(woven, detail.mul(crossing).mul(select(carbon, float(0.32), float(0.18))), float(0));

  return {
    color: weaveShade.add(1).mul(strength.mul(relief.z).mul(0.55).add(1)),
    roughness: (base: Node<"float">) => base.add(strength.mul(relief.y).mul(0.38)).clamp(0, 1),
    normal: (base: Node<"vec3">) => base.add(relief.mul(abs(strength))).normalize(),
  };
}

/** As `shelter` in the WebGL shader: ambient light is dimmed by the share of sky a point sees, never sunlight. */
export function skyShelter(boost: Node<"float">, bounce: number) {
  const sky = Fn((builder) => (builder.geometry.hasAttribute("aSky") ? attribute("aSky", "float") : float(0)))();
  return boost.max(1).mul(mix(float(bounce), float(1), sky));
}
