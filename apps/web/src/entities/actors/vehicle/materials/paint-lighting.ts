import { cameraWorldMatrix, clearcoatNormalView, float, mix, positionViewDirection, smoothstep } from "three/tsl";
import { MeshPhysicalNodeMaterial, type Node } from "three/webgpu";

/** Preserve shelter and clear-coat environment shaping without affecting direct light. */
export class PaintMaterial extends MeshPhysicalNodeMaterial {
  shelter!: Node<"float">;
  baked = false;

  override setupLightingModel() {
    const model = super.setupLightingModel();
    const indirect = model.indirect.bind(model);
    model.indirect = (builder) => {
      indirect(builder);
      const { reflectedLight: light } = builder.context as {
        reflectedLight: { indirectDiffuse: Node<"vec3">; indirectSpecular: Node<"vec3"> };
      };
      light.indirectDiffuse.mulAssign(this.shelter);
      light.indirectSpecular.mulAssign(this.shelter);
      const reflected = positionViewDirection
        .negate()
        .reflect(clearcoatNormalView)
        .transformDirection(cameraWorldMatrix);
      const facing = positionViewDirection.dot(clearcoatNormalView).clamp(0, 1);
      const sky = smoothstep(-0.08, 0.35, reflected.y);
      const street = this.baked
        ? mix(float(1), mix(float(1.7), float(2.8), sky), smoothstep(0.05, 0.55, facing))
        : mix(float(0.38), float(1.18), smoothstep(-0.15, 0.18, reflected.y));
      (model.clearcoatSpecularIndirect as Node<"vec3">).mulAssign(smoothstep(0.05, 0.6, this.shelter).mul(street));
    };
    return model;
  }
}
