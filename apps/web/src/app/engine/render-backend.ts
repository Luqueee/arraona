import { WebGLRenderer } from "three";
import { WebGPURenderer } from "three/webgpu";
import { profile } from "@arraona/shared";

export type RendererName = "webgl2" | "webgpu";
export interface RenderBackend {
  requested: RendererName;
  effective: RendererName;
  adapter: string;
  reason: string;
  device?: GPUDevice;
}

export function requestedRenderer(): RendererName {
  return new URLSearchParams(globalThis.location?.search).get("renderer") === "webgpu" ? "webgpu" : "webgl2";
}

export function webglFallback(requested: RendererName, reason = ""): RenderBackend {
  return { requested, effective: "webgl2", adapter: "", reason };
}

function requiredGpuFeatures(adapter: GPUAdapter): GPUFeatureName[] {
  const requiredFeatures: GPUFeatureName[] = ["core-features-and-limits"];
  if (adapter.features.has("float32-filterable")) requiredFeatures.push("float32-filterable");
  if (profile && adapter.features.has("timestamp-query")) requiredFeatures.push("timestamp-query");
  return requiredFeatures;
}

/** Probe before the game canvas acquires any graphics context. */
export async function selectRenderer(): Promise<RenderBackend> {
  const requested = requestedRenderer();
  if (requested === "webgl2") return webglFallback(requested);
  if (!globalThis.isSecureContext) return webglFallback(requested, "WebGPU requires a secure context");
  if (!navigator.gpu) return webglFallback(requested, "WebGPU is unavailable");
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return webglFallback(requested, "WebGPU adapter unavailable");
    // The full-resolution pipeline requires a texture size matching the WebGL high preset.
    if (adapter.limits.maxTextureDimension2D < 8192)
      return webglFallback(requested, "WebGPU texture limit is insufficient");
    if (!adapter.features.has("core-features-and-limits")) {
      return webglFallback(requested, "WebGPU core features required for multisampling are unavailable");
    }
    const device = await adapter.requestDevice({ requiredFeatures: requiredGpuFeatures(adapter) });
    const info = adapter.info;
    const name =
      [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(" ") ||
      "Unknown WebGPU adapter";
    return { requested, effective: "webgpu", adapter: name, reason: "", device };
  } catch (error) {
    return webglFallback(requested, `WebGPU initialization failed: ${String(error)}`);
  }
}

export function setRendererIdentity(canvas: HTMLCanvasElement, backend: RenderBackend, renderer: WebGLRenderer) {
  if (backend.effective === "webgl2") {
    const gl = renderer.getContext();
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    backend.adapter = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  }
  canvas.dataset.rendererRequested = backend.requested;
  canvas.dataset.rendererEffective = backend.effective;
  canvas.dataset.rendererAdapter = backend.adapter;
  canvas.dataset.rendererReason = backend.reason;
}

/** Fiber currently types its renderer as WebGLRenderer, including for async WebGPU factories. */
export async function createRenderer(canvas: HTMLCanvasElement, backend: RenderBackend): Promise<WebGLRenderer> {
  if (backend.effective === "webgl2") {
    return new WebGLRenderer({ canvas, antialias: false, stencil: false, powerPreference: "high-performance" });
  }
  const renderer = new WebGPURenderer({
    canvas,
    device: backend.device,
    // The HDR scene pass owns MSAA. The output quad has no geometric edges.
    antialias: false,
    stencil: false,
    // Capture brackets all passes; do not allocate Three's per-pass query pool.
    trackTimestamp: false,
  });
  try {
    await renderer.init();
    if (!("isWebGPUBackend" in renderer.backend) || !renderer.backend.isWebGPUBackend) {
      throw new Error("Three.js did not initialize a WebGPU backend");
    }
    // Three configures the canvas lazily; surface configuration errors before
    // Fiber mounts a scene that would otherwise keep rendering to a blank canvas.
    renderer.getContext();
    return renderer as unknown as WebGLRenderer;
  } catch (error) {
    if (renderer.hasInitialized()) await renderer.dispose();
    throw error;
  }
}
