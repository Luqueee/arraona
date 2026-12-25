import { float, normalView, positionViewDirection, smoothstep } from "three/tsl";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

/** Returns headlamp light towards the viewer from retroreflective traffic sheeting. */
export class PlateMaterial extends MeshStandardNodeMaterial {
  sheeting!: Node<"vec3">;

  override setupLightingModel() {
    const model = super.setupLightingModel();
    const direct = model.direct.bind(model);
    model.direct = (light, builder) => {
      direct(light, builder);
      const direction = light.lightDirection as Node<"vec3">;
      const color = light.lightColor as Node<"vec3">;
      const diffuse = light.reflectedLight.directDiffuse as Node<"vec3">;
      const back = smoothstep(0.9, 0.995, positionViewDirection.dot(direction));
      diffuse.addAssign(
        color
          .mul(this.sheeting)
          .mul(back)
          .mul(normalView.dot(direction).mul(float(3)).saturate()),
      );
    };
    return model;
  }
}
