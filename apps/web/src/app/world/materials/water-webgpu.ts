import { AddEquation, CustomBlending, type IUniform, OneFactor, OneMinusSrcAlphaFactor, type Scene } from "three";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import {
  Fn,
  attribute,
  cameraViewMatrix,
  cos,
  exp,
  float,
  fwidth,
  length,
  max,
  mix,
  normalView,
  normalize,
  positionView,
  positionViewDirection,
  property,
  reference,
  sin,
  smoothstep,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

/** Blend fog into both the premultiplied water and its coverage. */
function waterFog(waterOutput: Node<"vec4">) {
  return Fn((builder) => {
    const fog = (builder as typeof builder & { scene: Scene }).scene.fog;
    if (!fog || !("isFogExp2" in fog)) return waterOutput;
    const density = reference("density", "float", fog);
    const depth = positionView.z;
    const factor = float(1).sub(exp(density.mul(density).mul(depth).mul(depth).negate()));
    return mix(waterOutput, vec4(reference("color", "color", fog), 1), factor);
  })();
}

/** Water attenuates the bed while retaining the full specular reflection. */
export function createWaterNodeMaterial(time: IUniform<number>) {
  const material = new MeshStandardNodeMaterial({
    roughness: 0.06,
    metalness: 0,
    transparent: false,
    depthWrite: false,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  });
  const clock = reference("value", "float", time);
  const place = uv();
  const water = attribute("data", "vec2");
  const pixel = max(length(fwidth(place)), 1e-4);
  const p = place.add(sin(place.yx.mul(vec2(0.61, 0.53)).add(clock.mul(vec2(0.31, 0.27)))).mul(0.35));
  let slope: Node<"vec2"> = vec2(0);
  let x = 0.921061;
  let y = 0.389418;
  let size = 3.7;
  for (let i = 0; i < 9; i++) {
    const k = 6.2832 / size;
    const phase = p
      .dot(vec2(x, y))
      .mul(k)
      .add(clock.mul(Math.sqrt(9.8 * k) * 0.55));
    slope = slope.add(
      vec2(x, y)
        .mul(cos(phase))
        .mul(0.02)
        .mul(float(1).sub(smoothstep(0.2, 0.6, pixel.div(size)))),
    );
    [x, y] = [-0.737394 * x - 0.675463 * y, 0.675463 * x - 0.737394 * y];
    size *= 0.71;
  }
  const up = normalize(vec3(slope.x.negate(), 1, slope.y));
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(up, 0)).xyz);
  material.colorNode = mix(vec3(0.1, 0.36, 0.42), vec3(0.075, 0.08, 0.042), water.y);
  const cover = float(1).sub(exp(water.x.mul(mix(float(0.42), float(4.5), water.y)).negate()));
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  const mirror = float(0.02).add(float(0.98).mul(float(1).sub(facing).pow(5)));
  const diffuse = property("vec3", "totalDiffuse");
  const specular = property("vec3", "totalSpecular");
  const waterOutput = vec4(diffuse.mul(cover).add(specular), mix(cover, float(1), mirror));
  material.outputNode = waterFog(waterOutput);
  return material;
}
