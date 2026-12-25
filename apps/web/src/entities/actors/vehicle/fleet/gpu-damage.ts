import { wgsl, wgslFn } from "three/tsl";
import type { Node } from "three/webgpu";

// The same spatial damage field as the WebGL bodywork shader, in model space.
const noise = wgsl(`
fn fleetGrainCell(point: vec3f) -> vec3f {
  var p = fract(point * vec3f(0.1031, 0.1030, 0.0973));
  p += vec3f(dot(p, p.yxz + vec3f(33.33)));
  return fract((p.xxy + p.yxx) * p.zyx) - vec3f(0.5);
}
fn fleetGrainAt(p: vec3f) -> vec3f {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec3f(3.0) - 2.0 * f);
  return mix(
    mix(mix(fleetGrainCell(i), fleetGrainCell(i + vec3f(1, 0, 0)), f.x), mix(fleetGrainCell(i + vec3f(0, 1, 0)), fleetGrainCell(i + vec3f(1, 1, 0)), f.x), f.y),
    mix(mix(fleetGrainCell(i + vec3f(0, 0, 1)), fleetGrainCell(i + vec3f(1, 0, 1)), f.x), mix(fleetGrainCell(i + vec3f(0, 1, 1)), fleetGrainCell(i + vec3f(1, 1, 1)), f.x), f.y), f.z);
}`);

export const fleetDamage = wgslFn<[Node<"vec3">, Node<"vec3">]>(
  `
fn fleetDamage(spot: vec3f, hurt: vec3f) -> vec4f {
  var bare = 0.0;
  if (hurt.x >= 0.01) {
    let scratches = fleetGrainAt(spot * vec3f(14, 260, 14)).x * 0.8 + fleetGrainAt(spot * 7.0).y * 0.9;
    bare = smoothstep(0.62, 0.8, hurt.x * 0.66 + scratches);
  }
  let p = vec2f(spot.x + spot.z, spot.y) * mix(16.0, 46.0, min(hurt.z, 0.6));
  let width = max(0.018, fwidth(p.y) + fwidth(p.x)) * 0.6;
  if (hurt.z <= 0.01) { return vec4f(bare, 0, 0, 0); }
  let cell = floor(p);
  let inside = fract(p);
  var nearest = vec2f(0.0);
  var id = vec2f(0.0);
  var best = 9.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let offset = vec2f(f32(i), f32(j));
      let to = offset + fleetGrainCell(vec3f(cell + offset, 7.0)).xy + vec2f(0.5) - inside;
      let d = dot(to, to);
      if (d < best) { best = d; nearest = to; id = cell + offset; }
    }
  }
  var edge = 9.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let offset = vec2f(f32(i), f32(j));
      let to = offset + fleetGrainCell(vec3f(cell + offset, 7.0)).xy + vec2f(0.5) - inside;
      let across = to - nearest;
      if (dot(across, across) > 0.0001) { edge = min(edge, dot(0.5 * (to + nearest), normalize(across))); }
    }
  }
  let crack = max(clamp(width, 0.0, 0.32), 1.0 - smoothstep(0.0, width, edge));
  return vec4f(bare, crack, fract(fleetGrainCell(vec3f(id, 3.0)).x + 0.5), 0.0);
}`,
  [noise],
);

export const fleetCrease = wgslFn<[Node<"vec3">, Node<"float">, Node<"vec3">]>(
  `
fn fleetCrease(spot: vec3f, amount: f32, normal: vec3f) -> vec3f {
  if (amount < 0.01) { return normal; }
  return normalize(normal + amount * (0.45 * fleetGrainAt(spot * 9.0) + 0.16 * fleetGrainAt(spot * 31.0)));
}`,
  [noise],
);
