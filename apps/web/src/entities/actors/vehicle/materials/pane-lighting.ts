import {
  abs,
  float,
  max,
  mix,
  modelViewMatrix,
  normalLocal,
  normalView,
  positionLocal,
  positionView,
  positionViewDirection,
  select,
  smoothstep,
  vec3,
  vec4,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

function cabinReflection(diffuse: Node<"vec3">, front: Node<"float">, grazing: Node<"float">) {
  const reflection = positionView.normalize().reflect(normalView);
  const ray = vec4(reflection, 0).mul(modelViewMatrix).xyz.normalize();
  const side = smoothstep(0.38, 0.63, abs(positionLocal.x));
  const far = positionLocal.add(
    ray.mul(
      abs(positionLocal.x)
        .mul(2)
        .div(max(abs(ray.x), 0.25)),
    ),
  );
  const opening = smoothstep(0.77, 0.86, far.y)
    .mul(float(1).sub(smoothstep(1.16, 1.31, far.y)))
    .mul(smoothstep(0.025, 0.095, abs(far.z.sub(0.35))))
    .mul(float(1).sub(smoothstep(0.76, 0.95, abs(far.z.sub(0.25)))));
  const pillar = positionLocal.z.sub(positionLocal.y.sub(1).mul(0.56)).add(ray.z.mul(0.12));
  const edge = smoothstep(-0.22, -0.2, pillar)
    .mul(float(1).sub(smoothstep(-0.2, -0.065, pillar)))
    .add(
      float(1)
        .sub(smoothstep(0, 0.009, abs(pillar.add(0.235))))
        .mul(0.32),
    );
  const sheen = opening.mul(grazing.add(0.8)).add(edge.mul(grazing.add(0.85)));
  return vec3(0.68, 0.88, 1)
    .mul(
      diffuse
        .dot(vec3(0.3, 0.6, 0.1))
        .mul(2.4)
        .clamp(0.055, 0.16),
    )
    .mul(side)
    .mul(sheen)
    .mul(float(1).sub(front));
}

/** Window specular response and the reflected opposite cabin aperture. */
export class PaneMaterial extends MeshStandardNodeMaterial {
  inside!: Node<"bool">;
  outside!: Node<"bool">;
  hidden!: Node<"bool">;
  finish!: Node<"vec3">;

  override setupLightingModel() {
    const model = super.setupLightingModel();
    const finish = model.finish.bind(model);
    model.finish = (builder) => {
      finish(builder);
      const { reflectedLight: light, outgoingLight } = builder.context as {
        reflectedLight: {
          directDiffuse: Node<"vec3">;
          indirectDiffuse: Node<"vec3">;
          directSpecular: Node<"vec3">;
          indirectSpecular: Node<"vec3">;
        };
        outgoingLight: Node<"vec3">;
      };
      const diffuse = light.directDiffuse.add(light.indirectDiffuse);
      const front = select(
        positionLocal.z.lessThan(0),
        smoothstep(0, 0.12, normalLocal.z.sub(abs(normalLocal.x))),
        float(0),
      );
      const grazing = float(1).sub(abs(normalView.dot(positionViewDirection)).clamp(0, 1));
      const cabin = cabinReflection(diffuse, front, grazing);
      const interior = this.inside.and(this.hidden.not());
      const windowTint = max(smoothstep(0.55, 0.85, abs(normalLocal.x)), smoothstep(0.25, 0.95, positionLocal.z));
      const glint = mix(mix(float(0.22), float(0.085), windowTint), float(1), grazing.pow(3));
      const fresnel = float(0.04).add(grazing.pow(5).mul(0.96));
      const specular = light.directSpecular
        .add(light.indirectSpecular)
        .mul(select(interior, mix(this.finish.y, float(0.035), front), this.finish.y))
        .add(select(interior, cabin, vec3(0)));
      const outer = this.outside.and(this.hidden.not()).and(this.finish.x.greaterThan(0));
      const lifted = specular.add(light.indirectSpecular.mul(glint.div(fresnel).sub(1))).mul(vec3(0.76, 0.94, 1));
      outgoingLight.assign(diffuse.add(select(outer, lifted, specular)));
    };
    return model;
  }
}
