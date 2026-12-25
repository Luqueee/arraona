import type { Scene } from "three";
import { mix, positionWorld, smoothstep, uniform, vec4 } from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeBuilder } from "three/webgpu";

import type { Photo } from "./textures";

/** Blend the photograph edge into the scene fog after normal fog has been applied. */
export class ApronMaterial extends MeshStandardNodeMaterial {
  constructor(private readonly photo: Photo) {
    super();
  }

  override setupFog(builder: NodeBuilder, outputNode: Node) {
    const result = super.setupFog(builder, outputNode);
    const fog = (builder as NodeBuilder & { scene: Scene }).scene.fog;
    if (!fog) return result;
    const frame = uniform(this.photo.frame.value).onRenderUpdate(() => this.photo.frame.value);
    const plan = positionWorld.xz;
    const edge = plan.sub(frame.xy).min(frame.xy.add(frame.zw).sub(plan));
    const fade = smoothstep(0, 900, edge.x.min(edge.y));
    const fogColor = uniform(fog.color);
    const output = vec4(result as Node<"vec4">);
    return vec4(mix(fogColor, output.rgb, fade), output.a);
  }
}
