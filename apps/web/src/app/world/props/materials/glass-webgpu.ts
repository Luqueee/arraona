import { Color, DoubleSide } from "three";
import { attribute, float, mix, step, varying, vec3 } from "three/tsl";
import { MeshStandardNodeMaterial } from "three/webgpu";

/** The shelter roof is frosted; its vertical panes remain clear. */
export function createWebGPUGlassMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({
    color: new Color(0.61, 0.77, 0.74),
    roughness: 0.06,
    metalness: 0,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: DoubleSide,
  });
  const roof = varying(step(2.25, attribute("position", "vec3").y));
  material.colorNode = mix(vec3(0.61, 0.77, 0.74), vec3(0.66, 0.86, 0.77), roof);
  material.opacityNode = mix(float(0.18), float(0.68), roof);
  material.roughnessNode = mix(float(0.06), float(0.4), roof);
  return material;
}
