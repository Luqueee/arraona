import type { Camera, Group, Scene, WebGLRenderer } from "three";
import type { WebGPURenderer } from "three/webgpu";
import type { Quality } from "@arraona/shared";

export function recommendQuality(renderer: WebGLRenderer): Quality {
  const gpu = renderer as unknown as WebGPURenderer;
  const backend = gpu.backend as unknown as { device: GPUDevice };
  const limit = backend.device.limits.maxTextureDimension2D;
  const cores = navigator.hardwareConcurrency || 4;
  const ram = "deviceMemory" in navigator ? Number(navigator.deviceMemory) : Infinity;
  const pixels = innerWidth * innerHeight * Math.min(devicePixelRatio, 1.5) ** 2;
  if (cores <= 2 || ram <= 2 || limit < 8192) return "low";
  if (cores < 8 || ram <= 4 || limit < 16384 || pixels > 5_000_000) return "medium";
  return "high";
}

export async function compileOffscreen(gl: WebGLRenderer, scene: Scene, camera: Camera, object: Group | Scene = scene) {
  await gl.compileAsync(object, camera, scene);
}
