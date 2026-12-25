import { describe, expect, test } from "bun:test";
import {
  evaluateUltra,
  evaluatePromotion,
  intervalMetrics,
  type UltraSeries,
  ULTRA_SCENARIOS,
} from "../tools/performance/ultra-report";
import type { BenchmarkReport } from "../tools/performance/benchmark-report";

function series(): UltraSeries[] {
  return ULTRA_SCENARIOS.map((scenario): UltraSeries => {
    const intervals = Array(600).fill(16);
    const report = makeReport(scenario);
    return {
      scenario,
      report,
      runs: Array.from({ length: 3 }, () => ({
        complete: true,
        reason: null,
        intervals: [...intervals],
        visualEvidence: ["exterior.png", "interior.png", "rear.png"],
        simulationParity: true,
        geometryBackend: "ts",
      })),
    };
  });
}

function makeReport(scenario: (typeof ULTRA_SCENARIOS)[number]): BenchmarkReport {
  const capture = {
    complete: true,
    reason: null,
    intervals: { samples: 600, p50: 16, p95: 16, p99: 16 },
    overBudgetRatio: 0,
  };
  return {
    revision: "test",
    conditions: {
      scene: scenario === "track" ? "track" : "city",
      world: scenario === "track" ? null : "world",
      device: "Apple M5",
      browser: "Chrome 1",
      backend: "adapter",
      graphicsApi: "webgpu",
      quality: "ultra",
      viewport: "1440x900",
      drawingBuffer: "2880x1800",
      dpr: 2,
      car: "vallesa",
      timeOfDay: scenario === "city-night" ? 22 : 14,
      camera: "normal",
      mode: "external",
      count: 600,
      warmup: 120,
      route: scenario === "track" ? "track" : "city",
      routeVersion: "1",
      seed: 1,
    },
    runs: Array.from({ length: 3 }, () => ({
      mode: "external",
      pose: null,
      capture: { ...capture },
    })),
  };
}

describe("Ultra frame budget", () => {
  test("uses duration for FPS and strict 60 Hz budget", () => {
    const result = intervalMetrics([10, 1000 / 60, 20]);
    expect(result.fps).toBeCloseTo(3000 / (30 + 1000 / 60));
    expect(result.overBudgetRatio).toBe(1 / 3);
    expect(result.intervals).toEqual({
      samples: 3,
      p50: 1000 / 60,
      p95: 20,
      p99: 20,
    });
  });
  test("accepts exact percentile thresholds and rejects a single slow repetition", () => {
    const values = series();
    // Nearest-rank p95 is 17 and p99 is 25.
    values[0]!.runs[0]!.intervals = [...Array(562).fill(16), ...Array(31).fill(17), ...Array(7).fill(25)];
    const accepted = evaluateUltra(values, true, true);
    expect(accepted.accepted).toBe(true);
    expect(accepted.scenarios[0]!.runs[0]!.intervals.p95).toBe(17);
    expect(accepted.scenarios[0]!.runs[0]!.intervals.p99).toBe(25);
    values[0]!.runs[1]!.intervals.fill(18);
    expect(evaluateUltra(values, true, true).accepted).toBe(false);
  });
  test("applies the effective FPS boundary to every run", () => {
    const values = series();
    values[0]!.runs[0]!.intervals.fill(1000 / 59.5);
    expect(evaluateUltra(values, true, true).accepted).toBe(true);
    values[0]!.runs[0]!.intervals.fill(1000 / 59.49);
    expect(evaluateUltra(values, true, true).accepted).toBe(false);
  });
  test("rejects a different city night route", () => {
    const values = series();
    values[2]!.report.conditions.routeVersion = "2";
    expect(evaluateUltra(values, true, true).accepted).toBe(false);
  });
});

describe("Ultra frame budget", () => {
  test("rejects incomplete samples, missing parity and changed native resolution", () => {
    const values = series();
    values[1]!.runs[0]!.intervals.pop();
    expect(evaluateUltra(values, true, true).accepted).toBe(false);
    expect(evaluateUltra(series(), false, true).accepted).toBe(false);
    const resized = series();
    resized[0]!.report.conditions.drawingBuffer = "1440x900";
    expect(evaluateUltra(resized, true, true).accepted).toBe(false);
  });
  test("rejects duplicated visual evidence and unknown compute backends", () => {
    const values = series();
    values[0]!.runs[0]!.visualEvidence = ["same.png", "same.png", "same.png"];
    expect(evaluateUltra(values, true, true).accepted).toBe(false);
    const candidate = series();
    candidate[1]!.runs[0]!.geometryBackend = null;
    expect(
      evaluatePromotion({
        base: series(),
        candidate,
        target: "track",
        visualParity: true,
        simulationParity: true,
        interleaved: true,
      }).problems,
    ).toContain("city-day: effective geometry backend is unknown, mixed or changed during the series");
    const track = series();
    for (const run of track[0]!.runs) run.geometryBackend = null;
    expect(
      evaluatePromotion({
        base: track,
        candidate: track,
        target: "track",
        visualParity: true,
        simulationParity: true,
        interleaved: true,
      }).problems,
    ).not.toContain("track: effective geometry backend is unknown, mixed or changed during the series");
  });
});

describe("Ultra frame budget", () => {
  test("retains the stable backend without measurable comparable improvement", () => {
    const result = evaluatePromotion({
      base: series(),
      candidate: series(),
      target: "track",
      visualParity: true,
      simulationParity: true,
      interleaved: true,
    });
    expect(result.promote).toBe(false);
    expect(result.stableBackendRetained).toBe(true);
  });
});
