import type { Camera } from "three";
import { gaussianBlur } from "three/addons/tsl/display/GaussianBlurNode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import {
  clearcoat,
  float,
  normalView,
  packNormalToRGB,
  positionViewDirection,
  roughness,
  sample,
  smoothstep,
  specularColorBlended,
  unpackRGBToNormal,
  vec4,
} from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";

/**
 * View normal plus how strongly the pixel mirrors the street, written by the scene pass. Car lacquer and glazing do;
 * walls, tarmac and materials without these properties stay at zero and cost no ray.
 */
export function reflectiveSurface() {
  const grazing = normalView.dot(positionViewDirection).clamp(0, 1).oneMinus().pow(3);
  const glazing = specularColorBlended.r
    .sub(0.045)
    .mul(7)
    .clamp(0, 0.3)
    .mul(smoothstep(0.15, 0.4, roughness).oneMinus());
  const mirror = clearcoat.mul(0.22).max(glazing).mul(grazing.mul(1.2).add(0.7)).clamp(0, 0.45);
  return vec4(packNormalToRGB(normalView), mirror);
}

/** Low-resolution screen-space reflections, only traced where `reflectiveSurface` marked a mirror. */
export function streetReflections(color: TextureNode, depth: TextureNode, surface: TextureNode, camera: Camera) {
  // The march reads normals at other pixels too, so it needs a node it can sample anywhere.
  const normal = sample((coord) => unpackRGBToNormal(surface.sample(coord).rgb)) as unknown as Node<"vec3">;
  // SSRNode does not build without a roughness node; zero keeps its own mip blur out of the way.
  const trace = ssr(color, depth, normal, { metalnessNode: surface.a, roughnessNode: float(0), camera });
  trace.blurQuality = 1;
  // A third of the resolution and few steps: the blur below hides what a finer march would add.
  trace.resolutionScale = 0.35;
  trace.quality.value = 0.25;
  trace.maxDistance.value = 20;
  trace.thickness.value = 0.2;
  // The coarse march is blocky up close; one soft blur hides it.
  const blurred = gaussianBlur(trace.getTextureNode(), null, 2);
  return {
    color: blurred.getTextureNode().rgb,
    dispose() {
      blurred.dispose();
      trace.dispose();
    },
  };
}
