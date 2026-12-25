import { MeshStandardNodeMaterial, type Node } from "three/webgpu";

/** Shelter dims indirect diffuse and specular light equally. */
export class SolidMaterial extends MeshStandardNodeMaterial {
  shelter!: Node<"float">;

  override setupLightingModel() {
    const model = super.setupLightingModel();
    const indirect = model.indirect.bind(model);
    model.indirect = (builder) => {
      indirect(builder);
      const { reflectedLight } = builder.context as {
        reflectedLight: { indirectDiffuse: Node<"vec3">; indirectSpecular: Node<"vec3"> };
      };
      reflectedLight.indirectDiffuse.mulAssign(this.shelter);
      reflectedLight.indirectSpecular.mulAssign(this.shelter);
    };
    return model;
  }
}
