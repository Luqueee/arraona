import {
  HalfFloatType,
  ShaderChunk,
  WebGLRenderTarget,
  type Camera,
  type Group,
  type Scene,
  type WebGLRenderer,
} from "three";

import type { Quality } from "@arraona/shared";

const compatibilityMode = new URLSearchParams(globalThis.location?.search).has("compat");

/** Constant matrix indices avoid expensive dynamic uniform reads on ANGLE/Metal.
 * Keep Three's PCF and back-to-front fade intact, including the overlap band. */
function specializeSunCascades(source: string) {
  if (!source.includes("#define SUN_LIGHT_CASCADES 2")) return source;
  const loop = /^([ \t]*)for \( int i = SUN_LIGHT_CASCADES - 1; i >= 0; i -- \) \{([\s\S]*?)^\1\}/m;
  return source.replace(loop, (_, indent: string, body: string) => {
    const cascade = (index: number) => `${indent}{ const int i = ${index};${body}${indent}}`;
    return `${cascade(1)}\n${cascade(0)}`;
  });
}

export const sunShadowChunk = specializeSunCascades(ShaderChunk.shadowmap_pars_fragment);

export function rendersDirectly(gl: WebGLRenderer) {
  if ("isWebGPURenderer" in gl && gl.isWebGPURenderer) return false;
  return (
    compatibilityMode ||
    !(gl.extensions.has("EXT_color_buffer_float") || gl.extensions.has("EXT_color_buffer_half_float"))
  );
}

function hardwarePreset(limit: number): Quality {
  const cores = navigator.hardwareConcurrency || 4;
  const ram = "deviceMemory" in navigator ? Number(navigator.deviceMemory) : Infinity;
  const pixels = innerWidth * innerHeight * Math.min(devicePixelRatio, 1.5) ** 2;
  if (cores <= 2 || ram <= 2 || limit < 8192) return "low";
  if (cores < 8 || ram <= 4 || limit < 16384 || pixels > 5_000_000) return "medium";
  return "high";
}

export function recommendQuality(renderer: WebGLRenderer): Quality {
  if ("isWebGPURenderer" in renderer && renderer.isWebGPURenderer) return hardwarePreset(8192);
  if (rendersDirectly(renderer)) return "low";
  const gl = renderer.getContext();
  if (!("getInternalformatParameter" in gl)) return "low";
  const preset = hardwarePreset(renderer.capabilities.maxTextureSize);
  if (preset !== "high") return preset;
  // HDR colour and the AO depth attachment must both support four samples.
  for (const format of [gl.RGBA16F, gl.DEPTH_COMPONENT32F]) {
    const samples: Int32Array = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES);
    if (!samples?.includes(4)) return "medium";
  }
  return "high";
}

/** Shaders differ between canvas and off-screen output, and post-processing draws the scene off-screen. */
export async function compileOffscreen(gl: WebGLRenderer, scene: Scene, camera: Camera, object: Group | Scene = scene) {
  if ("isWebGPURenderer" in gl && gl.isWebGPURenderer) {
    await gl.compileAsync(object, camera, scene);
    return;
  }
  if (rendersDirectly(gl)) {
    await gl.compileAsync(object, camera, scene);
    return;
  }
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  const previous = gl.getRenderTarget();
  try {
    let compiled: Promise<unknown>;
    try {
      gl.setRenderTarget(target);
      compiled = gl.compileAsync(object, camera, scene);
    } finally {
      gl.setRenderTarget(previous);
    }
    await compiled;
  } finally {
    target.dispose();
  }
}
