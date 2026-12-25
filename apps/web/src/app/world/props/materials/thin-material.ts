import { float, normalView, positionViewDirection } from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

/** Adds the broad backlight and focused forward glow of thin foliage and fabric. */
export class ThinMaterial extends MeshStandardNodeMaterial {
  transmitted!: Node<"vec3">;

  override setupLightingModel() {
    const model = super.setupLightingModel();
    const direct = model.direct.bind(model);
    model.direct = (light, builder) => {
      direct(light, builder);
      const direction = light.lightDirection as Node<"vec3">;
      const color = light.lightColor as Node<"vec3">;
      const diffuse = light.reflectedLight.directDiffuse as Node<"vec3">;
      const back = float(0.35).sub(normalView.dot(direction).mul(0.65)).saturate();
      const through = positionViewDirection.dot(direction).negate().saturate().pow(4);
      diffuse.addAssign(
        color
          .mul(this.transmitted)
          .mul(back.add(through.mul(0.6)))
          .mul(1 / Math.PI),
      );
    };
    return model;
  }
}
