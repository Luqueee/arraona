import { describe, expect, test } from "bun:test";
import type { Camera, Light, Scene, WebGLRenderer } from "three";
import { profileShadows } from "../../apps/web/src/app/engine/env/shadows/profile";

describe("shadow pass profiling", () => {
  test("measures full shadow submissions without changing animated shadow updates", () => {
    const calls: unknown[][] = [];
    const shadowMap = {
      autoUpdate: true,
      render(...args: unknown[]) {
        expect(this).toBe(shadowMap);
        calls.push(args);
      },
    };
    const original = shadowMap.render;
    const renderer = { shadowMap } as unknown as WebGLRenderer;
    const capture = profileShadows(renderer);
    const lights = [] as Light[];
    const scene = {} as Scene;
    const camera = {} as Camera;
    renderer.shadowMap.render(lights, scene, camera);
    renderer.shadowMap.render(lights, scene, camera);
    const report = capture.stop();
    expect(calls).toEqual([
      [lights, scene, camera],
      [lights, scene, camera],
    ]);
    expect(shadowMap.autoUpdate).toBe(true);
    expect(shadowMap.render).toBe(original);
    expect(report.submission.passes).toBe(2);
    expect(report.submission.totalMs).toBeGreaterThanOrEqual(report.submission.peakMs);
    expect(report.generationGpu).toBeNull();
    expect(report.copyGpu).toBeNull();
    expect(report.samplingGpu).toBeNull();
    expect(report.cache).toBe("unavailable");
    expect(capture.stop()).toBe(report);
  });
});

describe("shadow pass profiling", () => {
  test("does not nest GPU queries when another profiler is active", () => {
    const extension = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
    const gl = {
      CURRENT_QUERY: 3,
      getExtension: () => extension,
      getQuery: () => ({}),
      getParameter: () => false,
    };
    const renderer = { shadowMap: { render() {} }, getContext: () => gl } as unknown as WebGLRenderer;
    const capture = profileShadows(renderer, { gpu: true });
    renderer.shadowMap.render([], {} as Scene, {} as Camera);
    const report = capture.stop();
    expect(report.gpuQueryConflicts).toBe(1);
    expect(report.generationGpu?.available).toBe(false);
  });

  test("preserves shadow renderer failures and can restore the original", () => {
    const error = new Error("shadow failure");
    const original = () => {
      throw error;
    };
    const shadowMap = { render: original };
    const renderer = { shadowMap } as unknown as WebGLRenderer;
    const capture = profileShadows(renderer);
    expect(() => renderer.shadowMap.render([], {} as Scene, {} as Camera)).toThrow(error);
    expect(capture.stop().submission.passes).toBe(1);
    expect(shadowMap.render).toBe(original);
  });
});
