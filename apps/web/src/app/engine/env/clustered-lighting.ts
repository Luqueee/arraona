import type { Light } from "three";
import type { WebGPURenderer } from "three/webgpu";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import ClusteredLightsNode from "three/addons/tsl/lighting/ClusteredLightsNode.js";

// Bounding the total clustered lights to the per-cluster capacity guarantees that
// every possible overlap fits. Excess lights retain Three's ordinary direct path.
const CLUSTER_CAPACITY = 64;

class OverflowSafeLightsNode extends ClusteredLightsNode {
  override setLights(lights: Light[]): this {
    super.setLights(lights);
    for (let i = CLUSTER_CAPACITY; i < this.clusteredLights.length; i++) {
      this.materialLights.push(this.clusteredLights[i]!);
    }
    if (this.clusteredLights.length > CLUSTER_CAPACITY) {
      this.clusteredLights.length = CLUSTER_CAPACITY;
    }
    return this;
  }
}

class OverflowSafeLighting extends ClusteredLighting {
  override createNode(lights: Light[] = []): ClusteredLightsNode {
    return new OverflowSafeLightsNode(CLUSTER_CAPACITY, this.tileSize, this.zSlices, CLUSTER_CAPACITY).setLights(
      lights,
    );
  }
}

/** Install the opt-in Forward+ experiment for this renderer generation only. */
export function installClusteredLighting(renderer: WebGPURenderer): () => void {
  const previous = renderer.lighting;
  const lighting = new OverflowSafeLighting(CLUSTER_CAPACITY, 32, 24, CLUSTER_CAPACITY);
  renderer.lighting = lighting;
  return () => {
    if (renderer.lighting === lighting) renderer.lighting = previous;
    lighting.dispose();
  };
}
