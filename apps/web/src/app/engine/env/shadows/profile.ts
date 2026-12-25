import { GpuTimer, type GpuReport } from "@arraona/engine";
import type { WebGLRenderer } from "three";

export interface ShadowProfileReport {
  /** CPU time spent submitting the complete Three.js shadow pass, not GPU execution. */
  submission: { passes: number; totalMs: number; peakMs: number };
  generationGpu: GpuReport | null;
  gpuQueryConflicts: number;
  /** Three's built-in shadow pass does not expose separate copy or sampling passes. */
  copyGpu: null;
  samplingGpu: null;
  cache: "unavailable";
}

/**
 * Instruments the existing WebGL shadow pass without changing shadow updates.
 * Start explicitly and stop after the measured route. GPU measurements are skipped
 * while another elapsed-time query is active. Stop before disposing the renderer.
 */
export function profileShadows(renderer: WebGLRenderer, options: { gpu?: boolean } = {}) {
  const shadowMap = renderer.shadowMap;
  const original = shadowMap.render;
  const gl = options.gpu ? (renderer.getContext() as WebGL2RenderingContext) : null;
  const extension = gl?.getExtension("EXT_disjoint_timer_query_webgl2") as
    | { TIME_ELAPSED_EXT: number }
    | null
    | undefined;
  const timer = gl ? new GpuTimer(gl) : null;
  let gpuQueryConflicts = 0;
  const submission = { passes: 0, totalMs: 0, peakMs: 0 };
  let stopped: ShadowProfileReport | undefined;

  const render: typeof original = function (this: typeof shadowMap, ...args) {
    if (stopped) return original.apply(this, args);
    const start = performance.now();
    const conflict = !!(gl && extension && gl.getQuery(extension.TIME_ELAPSED_EXT, gl.CURRENT_QUERY));
    if (conflict) gpuQueryConflicts++;
    else timer?.begin();
    try {
      return original.apply(this, args);
    } finally {
      if (!conflict) timer?.end();
      const elapsed = performance.now() - start;
      submission.passes++;
      submission.totalMs += elapsed;
      submission.peakMs = Math.max(submission.peakMs, elapsed);
    }
  };
  shadowMap.render = render;

  return {
    stop(): ShadowProfileReport {
      if (stopped) return stopped;
      // Do not remove a wrapper another owner installed after us.
      if (shadowMap.render === render) shadowMap.render = original;
      stopped = {
        submission: { ...submission },
        generationGpu: timer?.finish() ?? null,
        gpuQueryConflicts,
        copyGpu: null,
        samplingGpu: null,
        cache: "unavailable",
      };
      return stopped;
    },
  };
}
