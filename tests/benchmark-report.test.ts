import { describe, expect, test } from "bun:test";
import { checkScene, compare, withDeadline, type BenchmarkReport } from "../tools/performance/benchmark-report";
import type { CaptureReport } from "../apps/web/src/app/engine/frame-capture";

const conditions = {
  scene: "track",
  world: null,
  device: "device",
  browser: "browser",
  backend: "gpu",
  quality: "high",
  viewport: "1280x720",
  dpr: 1,
  car: "vallesa",
  timeOfDay: 17.5,
  camera: "normal",
  mode: "profile",
  count: 600,
  warmup: 120,
};
function report(values: number[]): BenchmarkReport {
  return {
    revision: "revision",
    conditions: { ...conditions },
    runs: values.map((p95) => ({
      mode: "profile",
      pose: null,
      capture: {
        complete: true,
        reason: null,
        intervals: { samples: 600, p50: p95, p95, p99: p95 },
        overBudgetRatio: 0,
        cpu: {},
        gpu: {
          available: false,
          pending: 0,
          discarded: 0,
          omitted: 0,
          ms: { samples: 0, p50: null, p95: null, p99: null },
        },
      } satisfies CaptureReport,
    })),
  };
}

test("rejects a city redirected to track", () => {
  expect(() => checkScene("city", "http://localhost/?pista&perfil")).toThrow("redirected");
  expect(() => checkScene("city", "http://localhost/?perfil")).not.toThrow();
});

test("bounds captures that never finish", async () => {
  const unfinished = Promise.withResolvers<never>();
  await expect(withDeadline(() => unfinished.promise, 1)).rejects.toThrow("timed out");
});

describe("benchmark comparison", () => {
  test("compares median p95 and reports dispersion", () => {
    const result = compare(report([10, 20, 30]), report([8, 16, 24]));
    expect(result.comparable).toBe(true);
    expect(result.improvementPercent).toBe(20);
    expect(result.base.dispersion).toEqual({ samples: 3, p50: 20, p95: 30, p99: 30 });
  });
  test("blocks every changed condition", () => {
    for (const [field, value] of Object.entries({
      scene: "city",
      world: "different",
      device: "different",
      backend: "different",
      browser: "different",
      quality: "low",
      count: 5,
      warmup: 1,
      viewport: "1440x900",
      dpr: 2,
      route: "other",
      routeVersion: "2",
      seed: 3,
      graphicsApi: "webgpu",
      drawingBuffer: "2880x1800",
    })) {
      const candidate = report([10]);
      Object.assign(candidate.conditions, { [field]: value });
      const result = compare(report([20]), candidate);
      expect(result.comparable).toBe(false);
      expect(result.improvementPercent).toBeNull();
      expect(result.differences.some((difference) => difference.field === field)).toBe(true);
    }
  });
});

describe("benchmark comparison", () => {
  test("excludes incomplete captures and requires explicit mode override", () => {
    const candidate = report([10]);
    candidate.runs[0]!.capture.complete = false;
    expect(compare(report([20]), candidate).comparable).toBe(false);
    candidate.runs.push(report([12]).runs[0]!);
    expect(compare(report([20]), candidate).candidate.complete).toBe(1);
    expect(compare(report([20]), candidate).candidate.medianP95).toBe(12);
    candidate.runs[0]!.capture.complete = true;
    const external: BenchmarkReport = {
      ...candidate,
      conditions: { ...candidate.conditions, mode: "external" },
      runs: candidate.runs.map(({ capture, pose }) => ({
        mode: "external",
        pose,
        capture: {
          complete: capture.complete,
          reason: capture.reason,
          intervals: capture.intervals,
          overBudgetRatio: capture.overBudgetRatio,
        },
      })),
    };
    expect(compare(report([20]), external).comparable).toBe(false);
    expect(compare(report([20]), external, true).comparable).toBe(true);
  });
  test("compares legacy runs and rejects malformed or inconsistent input", () => {
    const legacy = JSON.parse(JSON.stringify(report([20])));
    delete legacy.runs[0].mode;
    expect(compare(legacy, report([10])).improvementPercent).toBe(50);
    legacy.runs[0].capture.intervals.p95 = "10";
    expect(() => compare(legacy, report([10]))).toThrow("p95");
    legacy.runs[0].capture.intervals.p95 = 10;
    legacy.runs[0].mode = "external";
    expect(() => compare(legacy, report([10]), true)).toThrow("mode");
  });
});
