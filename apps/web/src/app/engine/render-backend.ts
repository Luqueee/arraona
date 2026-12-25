import { WebGPURenderer } from "three/webgpu";
import type { WebGLRenderer } from "three";
import { profile } from "@arraona/shared";

export interface RenderBackend {
  adapter: string;
  device: GPUDevice;
}

export async function selectRenderer(): Promise<RenderBackend> {
  if (!globalThis.isSecureContext) throw new Error("WebGPU requiere una conexión segura");
  if (!navigator.gpu) throw new Error("WebGPU no está disponible");
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("No hay un adaptador WebGPU disponible");
  if (!adapter.features.has("core-features-and-limits"))
    throw new Error("El adaptador no dispone de las funciones WebGPU necesarias");
  const requiredFeatures: GPUFeatureName[] = ["core-features-and-limits"];
  if (adapter.features.has("float32-filterable")) requiredFeatures.push("float32-filterable");
  if (profile && adapter.features.has("timestamp-query")) requiredFeatures.push("timestamp-query");
  const device = await adapter.requestDevice({
    requiredFeatures,
    requiredLimits: {
      maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
      maxVertexAttributes: adapter.limits.maxVertexAttributes,
    },
  });
  const info = adapter.info;
  const name =
    [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(" ") ||
    "Unknown WebGPU adapter";
  return { adapter: name, device };
}

export function setRendererIdentity(canvas: HTMLCanvasElement, backend: RenderBackend) {
  canvas.dataset.rendererRequested = "webgpu";
  canvas.dataset.rendererEffective = "webgpu";
  canvas.dataset.rendererAdapter = backend.adapter;
}

/** Fiber types its renderer as WebGLRenderer, including async WebGPU factories. */
export async function createRenderer(canvas: HTMLCanvasElement, backend: RenderBackend): Promise<WebGLRenderer> {
  const renderer = new WebGPURenderer({
    canvas,
    device: backend.device,
    antialias: false,
    stencil: false,
    trackTimestamp: false,
  });
  try {
    await renderer.init();
    if (!("isWebGPUBackend" in renderer.backend) || !renderer.backend.isWebGPUBackend)
      throw new Error("Three.js did not initialize a WebGPU backend");
    renderer.getContext();
    return renderer as unknown as WebGLRenderer;
  } catch (error) {
    if (renderer.hasInitialized()) await renderer.dispose();
    throw error;
  }
}
