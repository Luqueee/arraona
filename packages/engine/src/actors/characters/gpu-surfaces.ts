import type { MeshStandardMaterial, Texture } from "three";
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Node } from "three/webgpu";
import {
  bitangentViewFrame,
  diffuseContribution,
  dot,
  faceDirection,
  float,
  materialNormal,
  max,
  normalize,
  normalView,
  positionViewDirection,
  tangentViewFrame,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";

/** Adds the same red-biased wrapped direct light used by the WebGL skin shader. */
class SkinNodeMaterial extends MeshPhysicalNodeMaterial {
  override setupLightingModel() {
    const model = super.setupLightingModel();
    const direct = model.direct.bind(model);
    model.direct = (light, builder) => {
      direct(light, builder);
      // Three declares these lighting-model inputs without their fixed vector widths.
      const direction = light.lightDirection as Node<"vec3">;
      const color = light.lightColor as Node<"vec3">;
      const diffuse = light.reflectedLight.directDiffuse as Node<"vec3">;
      const d = dot(normalView, direction);
      const width = vec3(0.34, 0.12, 0.07);
      const wrapped = vec3(d).add(width).div(width.add(1)).clamp(0, 1);
      const extra = max(wrapped.mul(wrapped).sub(d.clamp(0, 1)), vec3(0));
      diffuse.addAssign(
        extra
          .mul(color)
          .mul(diffuseContribution)
          .mul(1 / Math.PI),
      );
    };
    return model;
  }
}

function parameters(from: MeshStandardMaterial) {
  return {
    color: from.color,
    normalScale: from.normalScale,
    map: from.map,
    normalMap: from.normalMap,
    roughnessMap: from.roughnessMap,
    aoMap: from.aoMap,
    roughness: from.roughness,
    metalness: 0,
    side: from.side,
    opacity: from.opacity,
    transparent: from.transparent,
    alphaTest: from.alphaTest,
    depthWrite: from.depthWrite,
  };
}

export function gpuPhysical(from: MeshStandardMaterial, skin = false) {
  return skin ? new SkinNodeMaterial(parameters(from)) : new MeshPhysicalNodeMaterial(parameters(from));
}

/** Hair cards keep their front-facing normal and soften highlights towards the viewer. */
export function gpuCardNormals(material: MeshPhysicalNodeMaterial) {
  const normal = materialNormal.mul(faceDirection);
  material.normalNode = normalize(
    normal.add(positionViewDirection.mul(max(float(0.25).sub(dot(normal, positionViewDirection)), 0))),
  );
}

/** Combine baked folds and tiled thread relief in the view-space tangent frame. */
export function gpuCloth(from: MeshStandardMaterial, relief: Texture, tiles: number, strength: number) {
  const material = new MeshStandardNodeMaterial(parameters(from));
  const threads = texture(relief, uv().mul(tiles)).xy.mul(2).sub(vec2(1));
  const tangent = tangentViewFrame as Node<"vec3">;
  const bitangent = bitangentViewFrame as Node<"vec3">;
  material.normalNode = normalize(
    materialNormal.add(tangent.mul(threads.x).add(bitangent.mul(threads.y)).mul(strength)),
  );
  return material;
}
