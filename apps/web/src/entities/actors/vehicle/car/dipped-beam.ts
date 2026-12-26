import { SpotLight, Vector3 } from "three";
import { mix, positionWorld, renderGroup, smoothstep, uniform } from "three/tsl";
import { type Node, type NodeBuilder, SpotLightNode } from "three/webgpu";

/**
 * A spot light with a horizontal cut-off. `userData.cutoff` is 1 for dipped and fog beams, which stop just below lamp
 * height so they reach the road without bleaching tree crowns and walls, and 0 for full beams.
 */
export class DippedBeam extends SpotLight {}

class DippedBeamNode extends SpotLightNode {
  override setupDirect(builder: NodeBuilder) {
    const direct = super.setupDirect(builder);
    const beam = this.light;
    if (!direct || !beam) return direct;

    const lamp = uniform(new Vector3())
      .setGroup(renderGroup)
      .onRenderUpdate((_, self) => {
        self.value.setFromMatrixPosition(beam.matrixWorld);
      });
    const up = uniform(new Vector3(0, 1, 0))
      .setGroup(renderGroup)
      .onRenderUpdate((_, self) => {
        self.value.setFromMatrixColumn(beam.parent!.matrixWorld, 1).normalize();
      });
    const cutoff = uniform(1)
      .setGroup(renderGroup)
      .onRenderUpdate(() => beam.userData.cutoff as number);

    // Sine of the elevation above the car's horizontal plane.
    const elevation = positionWorld.sub(lamp).normalize().dot(up);
    const above = smoothstep(-0.012, 0.085, elevation).mul(cutoff);
    return { ...direct, lightColor: (direct.lightColor as Node<"vec3">).mul(mix(1, 0.1, above)) };
  }
}

DippedBeam.registerNode(DippedBeamNode);
