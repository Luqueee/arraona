import type { CaptureReport } from "../../apps/web/src/app/engine/frame-capture";

export type BenchApi = NonNullable<Window["__arraona"]> & {
  startBenchmark(options: {
    seed: number;
    inputs: readonly { tick: number; input: { forward: number } }[];
    checkpoints: readonly number[];
  }): void;
  benchmarkState(): {
    tick: number;
    seed?: number;
    geometryEffective?: "ts" | "scalar" | "simd" | "mixed" | null;
    checkpoints: { tick: number; position: number[]; cell: string }[];
    quality: string;
    timeOfDay: number;
  };
};

export interface CaptureContext {
  api: BenchApi;
  canvas: HTMLCanvasElement;
  renderer: string;
  adapter: string | undefined;
  url: string;
  timeOfDay: number;
  interrupted: boolean;
}

export interface CaptureOptions {
  route: {
    start: readonly [number, number, number] | null;
    inputs: readonly { tick: number; input: { forward: number } }[];
    checkpoints: readonly number[];
  };
  renderer: "webgl2" | "webgpu";
  timeOfDay: number;
  seed: number;
  profile: boolean;
  url: string;
}

export interface CaptureHelpers {
  canvas(renderer: string): HTMLCanvasElement;
  memory(): { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } | undefined;
  snapshotMemory(
    memory: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } | undefined,
  ): { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } | null;
  validCanvas(context: CaptureContext): boolean;
  valid(context: CaptureContext): boolean | undefined;
  warmup(context: CaptureContext): Promise<void>;
  checkCapture(context: CaptureContext, capture: CaptureReport | null): void;
  sample(
    context: CaptureContext,
    options: CaptureOptions,
  ): Promise<{
    intervals: number[];
    capture: CaptureReport | null;
  }>;
}

declare global {
  interface Window {
    __ultraCapture: CaptureHelpers;
  }
}

export function installCanvas() {
  const helpers = window.__ultraCapture;
  helpers.canvas = (renderer) => {
    const canvas = document.querySelector("canvas");
    if (!canvas || canvas.dataset.rendererEffective !== renderer)
      throw new Error("Effective renderer differs from requested renderer");
    if (canvas.width !== 2880 || canvas.height !== 1800 || devicePixelRatio !== 2)
      throw new Error("Drawing buffer or DPR differs from Ultra conditions");
    return canvas;
  };
  helpers.memory = () =>
    (
      performance as Performance & {
        memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };
      }
    ).memory;
  helpers.snapshotMemory = (memory) => {
    return memory
      ? {
          usedJSHeapSize: memory.usedJSHeapSize,
          totalJSHeapSize: memory.totalJSHeapSize,
          jsHeapSizeLimit: memory.jsHeapSizeLimit,
        }
      : null;
  };
}

export function installValidity() {
  const helpers = {} as CaptureHelpers;
  helpers.validCanvas = ({ canvas, renderer, adapter }) =>
    canvas.isConnected &&
    canvas.width === 2880 &&
    canvas.height === 1800 &&
    devicePixelRatio === 2 &&
    canvas.dataset.rendererEffective === renderer &&
    canvas.dataset.rendererAdapter === adapter;
  helpers.valid = (context) =>
    !context.interrupted &&
    location.href === context.url &&
    document.visibilityState === "visible" &&
    document.hasFocus() &&
    context.api.benchmarkActive?.(context.timeOfDay) &&
    helpers.validCanvas(context);
  window.__ultraCapture = helpers;
}

export function installSampler() {
  const helpers = window.__ultraCapture;
  helpers.warmup = async (context) => {
    for (let i = 0; i < 120; i++) {
      await new Promise(requestAnimationFrame);
      if (!helpers.valid(context)) throw new Error("Warmup interrupted or conditions changed");
    }
  };
  helpers.checkCapture = (context, capture) => {
    if (capture && !capture.complete) throw new Error(capture.reason ?? "Profiler interrupted");
    if (!helpers.valid(context)) throw new Error("Capture interrupted or conditions changed");
  };
  helpers.sample = async (context, { route, seed, profile }) => {
    await helpers.warmup(context);
    context.api.startBenchmark({ seed, inputs: route.inputs, checkpoints: route.checkpoints });
    const recording = profile ? context.api.capture?.(600) : null;
    if (profile && !recording) throw new Error("Missing frame profiler");
    const intervals: number[] = [];
    let previous = await new Promise<number>(requestAnimationFrame);
    for (let i = 0; i < 600; i++) {
      const now = await new Promise<number>(requestAnimationFrame);
      if (!helpers.valid(context)) throw new Error("Capture interrupted or conditions changed");
      intervals.push(now - previous);
      previous = now;
    }
    const capture = await recording;
    helpers.checkCapture(context, capture ?? null);
    return { intervals, capture: capture ?? null };
  };
}
