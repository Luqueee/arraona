import {
  clamp,
  float,
  fwidth,
  mix,
  mul,
  normalWorld,
  positionWorld,
  specularColorBlended,
  step,
  vec2,
  vec3,
} from "three/tsl";
import type { MeshStandardNodeMaterial, Node } from "three/webgpu";

type Scalar = Node<"float">;
type Vector2 = Node<"vec2">;
type Vector4 = Node<"vec4">;

interface SunInput {
  point: Vector2;
  hit: Vector2;
  depth: Scalar;
  inside: Scalar;
  cell: Vector4;
  opening: Vector4;
  direction: Node<"vec3">;
}

/** Moves the shadow lookup to the sunlight's entry point and clips it at the opening. */
export function facadeSun(input: SunInput) {
  const { point, hit, depth, inside, cell, opening, direction } = input;
  const normal = normalWorld.normalize();
  const tangent = vec3(normal.z, 0, normal.x.negate());
  const lightNormal = direction.dot(normal);
  const entry = hit.add(vec2(direction.dot(tangent), direction.y).div(lightNormal.max(0.01)).mul(depth));
  const shift = entry.sub(point).mul(inside).mul(step(0.01, lightNormal));
  const position = positionWorld.add(tangent.mul(shift.x)).add(vec3(0, shift.y, 0));
  const halfWidth = cell.z.mul(0.5);
  const r = clamp(entry.x.div(halfWidth), -1, 1);
  const top = cell.w.sub(opening.z.mul(0.001).mul(float(1).sub(float(1).sub(r.mul(r)).sqrt())));
  const pixel = fwidth(point).add(0.012).add(depth.mul(0.02));
  const x = clamp(halfWidth.sub(entry.x.abs()).div(pixel.x).add(0.5), 0, 1);
  const y = clamp(entry.y.min(top.sub(entry.y)).div(pixel.y).add(0.5), 0, 1);
  return { position, factor: mix(float(1), x.mul(y).mul(step(0.01, lightNormal)), inside.mul(step(0.001, depth))) };
}

/** Gives glazing its original dielectric reflectance. */
export function installGlassSpecular(material: MeshStandardNodeMaterial, glass: Scalar) {
  const original = material.setupSpecular.bind(material);
  material.setupSpecular = () => {
    original();
    specularColorBlended.assign(mix(specularColorBlended, vec3(0.085), glass));
  };
}

/** Applies the opening mask only to the sun's direct contribution. */
export function installFacadeSun(
  material: MeshStandardNodeMaterial,
  factor: Scalar,
  reflection: { tint: Node<"vec3">; amount: Scalar },
) {
  const original = material.setupLightingModel.bind(material);
  material.setupLightingModel = () => {
    const model = original();
    const direct = model.direct.bind(model);
    model.direct = (data, builder) => {
      const light = data.lightNode as unknown as { light?: { isSunLight?: boolean } };
      direct(
        light.light?.isSunLight ? { ...data, lightColor: mul(data.lightColor as Node<"vec3">, factor) } : data,
        builder,
      );
    };
    const indirect = model.indirectSpecular.bind(model);
    model.indirectSpecular = (builder) => {
      const context = builder.context as unknown as { radiance: Node<"vec3">; iblIrradiance: Node<"vec3"> };
      context.radiance.assign(
        mix(context.radiance, context.iblIrradiance.mul(reflection.tint).mul(1 / Math.PI), reflection.amount),
      );
      indirect(builder);
    };
    return model;
  };
}
