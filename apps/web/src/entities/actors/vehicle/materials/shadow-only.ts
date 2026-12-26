import { DoubleSide } from "three";
import { bool } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

/** Only the shadow maps ever see it: discarded on screen, because a WGSL fragment with no outputs is invalid. */
export function createShadowOnlyMaterial() {
  const material = new MeshBasicNodeMaterial({ depthWrite: false, side: DoubleSide });
  material.maskNode = bool(false);
  material.maskShadowNode = bool(true);
  return material;
}
