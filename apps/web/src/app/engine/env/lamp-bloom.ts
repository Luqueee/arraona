import { float, max, mix, rtt, smoothstep, step, textureSize, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";

function sizeOf(source: TextureNode) {
  return vec2(textureSize(source) as unknown as Node<"uvec2">);
}

function sample(source: TextureNode, x: number, y: number, border: boolean) {
  const coord = uv().add(vec2(x, y).div(sizeOf(source)));
  const value = source.sample(coord);
  if (!border) return value;
  const inside = step(0, coord.x).mul(step(coord.x, 1)).mul(step(0, coord.y)).mul(step(coord.y, 1));
  return value.mul(inside);
}

function downsample(source: TextureNode) {
  let value = sample(source, 0, 0, false).mul(0.05556);
  for (const x of [-1, 1]) for (const y of [-1, 1]) value = value.add(sample(source, x, y, true).mul(0.125));
  for (const [x, y] of [
    [-2, 2],
    [0, 2],
    [2, 2],
    [-2, 0],
    [2, 0],
    [-2, -2],
    [0, -2],
    [2, -2],
  ]) {
    value = value.add(sample(source, x!, y!, true).mul(0.05556));
  }
  return value;
}

function upsample(source: TextureNode, support: TextureNode) {
  let value = sample(source, 0, 0, false).mul(0.25);
  for (const x of [-1, 0, 1])
    for (const y of [-1, 0, 1]) {
      if (x === 0 && y === 0) continue;
      value = value.add(sample(source, x, y, false).mul(x === 0 || y === 0 ? 0.125 : 0.0625));
    }
  return mix(support, value, 0.85);
}

export function lampBloom(input: Node<"vec4">, night: Node<"float">) {
  const peak = max(input.r, max(input.g, input.b));
  const core = smoothstep(2.2, 8, peak).mul(night);
  const luminance = input.rgb.dot(vec3(0.2126, 0.7152, 0.0722));
  const mask = max(smoothstep(1.4, 1.8, luminance), core);
  const extract = rtt(input.mul(mask).mul(core.mul(1.6).add(1)), null, null, { depthBuffer: false });
  const targets = [extract];
  const levels: TextureNode[] = [];
  let previous: TextureNode = extract;
  for (let i = 0; i < 7; i++) {
    const next = rtt(downsample(previous), null, null, { depthBuffer: false, resolutionScale: 2 ** (-i - 1) });
    targets.push(next);
    levels.push(next);
    previous = next;
  }
  for (let i = 5; i >= 0; i--) {
    const next = rtt(upsample(previous, levels[i]!), null, null, {
      depthBuffer: false,
      resolutionScale: 2 ** (-i - 1),
    });
    targets.push(next);
    previous = next;
  }
  const size = sizeOf(extract);
  const offset = vec2(
    float((0.009 * 0.1 + 0.018 * 0.045) / 0.145)
      .mul(size.y)
      .div(size.x),
    0,
  );
  const wings = previous.sample(uv().sub(offset)).rgb.add(previous.sample(uv().add(offset)).rgb);
  const color = previous.rgb.mul(0.35).add(wings.mul(0.145).sub(0.006).max(0).mul(night));
  return {
    color: vec4(color, 1),
    dispose: () => {
      for (const target of targets) target.dispose();
    },
  };
}
