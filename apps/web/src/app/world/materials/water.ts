import type { IUniform } from "three";
import { createWaterNodeMaterial } from "./water-webgpu";

export function createWaterMaterial(time: IUniform<number>) {
  return createWaterNodeMaterial(time);
}
