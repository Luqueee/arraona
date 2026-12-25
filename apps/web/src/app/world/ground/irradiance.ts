import type { DataTexture, IUniform } from "three";
import type { MeshStandardNodeMaterial } from "three/webgpu";
import { litGroundNode } from "./irradiance-webgpu";
import type { TailSpill } from "./tail-spill";

interface GroundLights {
  spill: TailSpill;
  map: DataTexture | undefined;
  night: IUniform<number> | undefined;
}

/** Apply local lighting to ground materials. */
export function litGround(material: MeshStandardNodeMaterial, asphalt: boolean, lights: GroundLights) {
  litGroundNode(material, asphalt, lights);
}
