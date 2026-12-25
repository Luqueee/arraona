import type { InstancedBufferAttribute, IUniform } from "three";
import { type ArrayNode, MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node } from "three/webgpu";
import {
  abs,
  atan,
  buffer,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  element,
  float,
  floor,
  fract,
  fwidth,
  instanceIndex,
  length,
  materialColor,
  max,
  mix,
  modelViewMatrix,
  positionGeometry,
  pow,
  reference,
  sin,
  smoothstep,
  sqrt,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

/** Steel outlet with radial perforations. */
export function outletNodeMaterial() {
  const material = new MeshStandardNodeMaterial({ color: 0xbfc6c9, metalness: 0.48, roughness: 0.36 });
  const plate = uv().mul(2).sub(1);
  const radius = length(plate);
  const pixel = max(fwidth(radius), 0.001);
  const slots = mix(
    smoothstep(0.1, 0.4, cos(atan(plate.y, plate.x).mul(18))),
    float(0.4),
    smoothstep(0.04, 0.15, pixel),
  );
  const grate = slots.mul(float(1).sub(smoothstep(0.16, float(0.16).add(pixel), abs(radius.sub(0.65)))));
  const hole = float(1).sub(smoothstep(0.19, float(0.19).add(pixel), radius));
  material.colorNode = materialColor.rgb.mul(float(1).sub(max(grate, hole).mul(0.94)));
  return material;
}

/** Billboarded procedural spray; the existing instance matrices remain the single source of positions and scale. */
export function configureSprayNodeMaterial(
  material: MeshBasicNodeMaterial,
  matrices: InstancedBufferAttribute,
  time: IUniform<number>,
  night: IUniform<number>,
) {
  const matrix = element(buffer(matrices.array, "mat4", matrices.count) as unknown as ArrayNode<"mat4">, instanceIndex);
  const base = matrix.mul(vec4(0, 0, 0, 1)).xyz;
  const heightScale = matrix.mul(vec4(0, 1, 0, 0)).y;
  const widthScale = matrix.mul(vec4(1, 0, 0, 0)).x;
  const mistVertex = heightScale.lessThan(1.5).select(float(1), float(0));
  const phaseVertex = reference("value", "float", time).add(base.z.mul(0.31)).add(base.x.mul(0.52));
  const lift = float(0.78)
    .add(sin(phaseVertex.mul(2)).mul(0.16))
    .add(sin(phaseVertex.mul(4.7)).mul(0.06));
  const h = uv().y;
  const extent = h
    .greaterThanEqual(0.75)
    .select(1, mix(float(0.12).add(h.mul(float(0.04).add(h.mul(0.85)))), float(0.32).add(h.mul(0.92)), mistVertex));
  const offset = positionGeometry.x.mul(extent);
  const right = vec3(cameraViewMatrix.mul(vec4(1, 0, 0, 0)).x, 0, cameraViewMatrix.mul(vec4(0, 0, 1, 0)).x);
  const point = base.add(vec3(0, h.mul(heightScale).mul(lift), 0)).add(right.mul(offset).mul(widthScale));
  material.vertexNode = cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(point, 1));
  const coord = varying(vec2(offset.mul(2), h));
  const mist = varying(mistVertex);
  const phase = varying(phaseVertex);
  const height = coord.y;
  const x = abs(coord.x.add(height.mul(0.04).mul(sin(phase.mul(7).add(height.mul(9))))));
  const flecks = (p: Node<"vec2">) => {
    const cell = floor(p);
    const initial = fract(vec3(cell.x, cell.y, cell.x).mul(vec3(0.1031, 0.103, 0.0973)));
    const q = initial.add(initial.dot(initial.yzx.add(33.33)));
    return fract(q.x.add(q.y).mul(q.z));
  };
  const spray = flecks(vec2(coord.x.mul(64), height.mul(220).add(phase.mul(160))));
  const width = mix(float(0.12).add(height.mul(height).mul(0.85)), float(0.1).add(sqrt(height).mul(0.88)), mist);
  const veil = float(1)
    .sub(smoothstep(0, width, x))
    .mul(float(0.08).add(pow(spray, 4).mul(0.6)));
  const core = float(1)
    .sub(smoothstep(0.035, 0.12, x))
    .mul(float(1).sub(smoothstep(0.48, 0.94, height)));
  const glint = flecks(vec2(coord.x.mul(52), height.mul(125).sub(phase.mul(135))));
  const cover = veil
    .add(core.mul(mix(float(0.52).add(glint.mul(0.38)), float(0.1), mist)))
    .mul(float(1).sub(smoothstep(0.72, 1, height)));
  const light = mix(float(1), float(0.045), smoothstep(0, 0.85, reference("value", "float", night)));
  material.colorNode = mix(vec3(0.38, 0.64, 0.78), vec3(1.65), glint).mul(light);
  material.opacityNode = cover;
}
