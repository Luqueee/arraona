import type { Node } from "three/webgpu";
import { vec2 } from "three/tsl";

/** The same value noise used by the WebGL smoke and spray shaders. */
export function particleNoise(p: Node<"vec2">) {
  const cell = p.floor();
  const fraction = p.fract();
  const blend = fraction.mul(fraction).mul(fraction.mul(-2).add(3));
  const hash = (point: Node<"vec2">) => point.dot(vec2(127.1, 311.7)).sin().mul(43758.5453).fract();
  const bottom = hash(cell).mix(hash(cell.add(vec2(1, 0))), blend.x);
  const top = hash(cell.add(vec2(0, 1))).mix(hash(cell.add(vec2(1, 1))), blend.x);
  return bottom.mix(top, blend.y);
}
