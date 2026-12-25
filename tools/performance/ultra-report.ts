import { distribution } from "@arraona/engine";
import { compare, type BenchmarkReport } from "./benchmark-report";

export const ULTRA_SCENARIOS = ["track", "city-day", "city-night"] as const;
export type UltraScenario = (typeof ULTRA_SCENARIOS)[number];

export function intervalMetrics(intervals: readonly number[]) {
  if (!intervals.length || intervals.some((value) => !Number.isFinite(value) || value <= 0))
    throw new Error("Invalid frame intervals");
  const durationMs = intervals.reduce((sum, value) => sum + value, 0);
  return {
    intervals: distribution([...intervals]),
    durationMs,
    fps: (intervals.length * 1000) / durationMs,
    overBudgetRatio: intervals.filter((value) => value > 1000 / 60).length / intervals.length,
  };
}

export interface UltraRun {
  complete: boolean;
  reason: string | null;
  intervals: number[];
  visualEvidence: string[];
  simulationParity: boolean;
  memory?: {
    usedJSHeapSize: number;
    totalJSHeapSize: number;
    jsHeapSizeLimit: number;
  } | null;
  geometryBackend?: "ts" | "scalar" | "simd" | "mixed" | null;
}

export interface UltraSeries {
  scenario: UltraScenario;
  report: BenchmarkReport;
  runs: UltraRun[];
}

function scenarioSummary(series: UltraSeries[], scenario: UltraScenario, problems: string[]) {
  const matching = series.filter((entry) => entry.scenario === scenario);
  if (matching.length !== 1) {
    problems.push(`${scenario}: expected one series`);
    return { scenario, runs: [], dispersion: distribution([]) };
  }
  const entry = matching[0]!;
  const c = entry.report.conditions;
  if (invalidAcceptanceConditions(c, scenario)) problems.push(`${scenario}: invalid acceptance conditions`);
  if (entry.runs.length !== 3 || entry.report.runs.length !== 3)
    problems.push(`${scenario}: expected three repetitions`);
  const runs = entry.runs.map((run, index) => summarizeRun(run, entry, index, problems));
  return {
    scenario,
    runs,
    dispersion: distribution(runs.flatMap((run) => (run?.intervals.p95 == null ? [] : [run.intervals.p95]))),
  };
}

function incompleteRun(run: UltraRun, entry: UltraSeries, index: number) {
  return (
    !run.complete ||
    !entry.report.runs[index]?.capture.complete ||
    run.intervals.length !== 600 ||
    !run.simulationParity ||
    run.visualEvidence.length < 3 ||
    new Set(run.visualEvidence).size < 3 ||
    run.visualEvidence.some((path) => !path)
  );
}

function summarizeRun(run: UltraRun, entry: UltraSeries, index: number, problems: string[]) {
  const scenario = entry.scenario;
  if (incompleteRun(run, entry, index)) {
    problems.push(`${scenario}: repetition ${index + 1} incomplete or missing evidence`);
    return null;
  }
  try {
    const metrics = intervalMetrics(run.intervals);
    if (metrics.fps + 1e-10 < 59.5 || metrics.intervals.p95! > 17 || metrics.intervals.p99! > 25)
      problems.push(`${scenario}: repetition ${index + 1} exceeds budget`);
    return metrics;
  } catch {
    problems.push(`${scenario}: repetition ${index + 1} has invalid intervals`);
    return null;
  }
}

function invalidDeviceConditions(c: BenchmarkReport["conditions"]) {
  return (
    !/apple m5/i.test(c.device) ||
    !/^chrome /i.test(c.browser) ||
    !c.backend ||
    c.backend === "unknown" ||
    c.quality !== "ultra" ||
    c.viewport !== "1440x900" ||
    c.dpr !== 2 ||
    c.drawingBuffer !== "2880x1800"
  );
}

function invalidAcceptanceConditions(c: BenchmarkReport["conditions"], scenario: UltraScenario) {
  const expectedScene = scenario === "track" ? "track" : "city";
  return (
    c.scene !== expectedScene ||
    invalidDeviceConditions(c) ||
    c.car !== "vallesa" ||
    c.camera !== "normal" ||
    c.mode !== "external" ||
    c.count !== 600 ||
    c.warmup !== 120 ||
    invalidRouteConditions(c, scenario, expectedScene)
  );
}

function invalidRouteConditions(c: BenchmarkReport["conditions"], scenario: UltraScenario, expectedScene: string) {
  return (
    (scenario !== "track" && c.timeOfDay !== (scenario === "city-day" ? 14 : 22)) ||
    !c.route ||
    !c.routeVersion ||
    !Number.isSafeInteger(c.seed) ||
    !c.graphicsApi ||
    (expectedScene === "city" && !c.world)
  );
}

/** Every repetition must pass; a median cannot hide a slow or incomplete run. */
export function evaluateUltra(series: UltraSeries[], visualParity: boolean, simulationParity: boolean) {
  const problems: string[] = [];
  const summaries = ULTRA_SCENARIOS.map((scenario) => scenarioSummary(series, scenario, problems));
  validateSharedConditions(series, problems);
  if (!visualParity || !simulationParity) problems.push("Visual and simulation parity are required");
  return {
    accepted: problems.length === 0,
    criteria: {
      minFps: 59.5,
      maxP95Ms: 17,
      maxP99Ms: 25,
      budgetMs: 1000 / 60,
      samples: 600,
      repetitions: 3,
    },
    problems,
    scenarios: summaries,
  };
}

function validateSharedConditions(series: UltraSeries[], problems: string[]) {
  const day = series.find((entry) => entry.scenario === "city-day")?.report.conditions;
  const night = series.find((entry) => entry.scenario === "city-night")?.report.conditions;
  if (day && night && differentCityRoute(day, night))
    problems.push("City day and night must use the same world and route");
  const reference = series[0]?.report.conditions;
  if (
    reference &&
    series.some(
      ({ report: { conditions: c } }) =>
        c.device !== reference.device ||
        c.browser !== reference.browser ||
        c.backend !== reference.backend ||
        c.graphicsApi !== reference.graphicsApi,
    )
  )
    problems.push("Device, browser and graphics backend must match across scenarios");
}

function differentCityRoute(day: BenchmarkReport["conditions"], night: BenchmarkReport["conditions"]) {
  return (
    day.route !== night.route ||
    day.routeVersion !== night.routeVersion ||
    day.seed !== night.seed ||
    day.world !== night.world
  );
}

/** Promotion requires comparable, interleaved results, improvement beyond baseline dispersion and no other route regression. */
export function evaluatePromotion({
  base,
  candidate,
  target,
  visualParity,
  simulationParity,
  interleaved,
}: {
  base: UltraSeries[];
  candidate: UltraSeries[];
  target: UltraScenario;
  visualParity: boolean;
  simulationParity: boolean;
  interleaved: boolean;
}) {
  const acceptance = evaluateUltra(candidate, visualParity, simulationParity);
  const problems = [...acceptance.problems];
  if (!interleaved) problems.push("Interleaved repetitions are required");
  const pair = { base, candidate };
  const comparisons = ULTRA_SCENARIOS.map((scenario) => promotionComparison(pair, scenario, target, problems));
  return {
    promote: problems.length === 0,
    stableBackendRetained: problems.length !== 0,
    problems,
    acceptance,
    comparisons,
  };
}

function invalidKernels(base: UltraRun["geometryBackend"][], candidate: UltraRun["geometryBackend"][]) {
  return (
    base.length !== 1 ||
    candidate.length !== 1 ||
    base.includes(null) ||
    candidate.includes(null) ||
    base.includes("mixed") ||
    candidate.includes("mixed")
  );
}

function promotionComparison(
  pair: { base: UltraSeries[]; candidate: UltraSeries[] },
  scenario: UltraScenario,
  target: UltraScenario,
  problems: string[],
) {
  const before = pair.base.find((entry) => entry.scenario === scenario);
  const after = pair.candidate.find((entry) => entry.scenario === scenario);
  if (
    !before ||
    !after ||
    before.runs.length !== 3 ||
    after.runs.length !== 3 ||
    before.runs.some((run) => !run.complete) ||
    after.runs.some((run) => !run.complete)
  ) {
    problems.push(`${scenario}: missing complete comparison repetitions`);
    return { scenario, result: null };
  }
  const baseKernels = [...new Set(before.runs.map((run) => run.geometryBackend ?? null))];
  const candidateKernels = [...new Set(after.runs.map((run) => run.geometryBackend ?? null))];
  if (scenario !== "track" && invalidKernels(baseKernels, candidateKernels))
    problems.push(`${scenario}: effective geometry backend is unknown, mixed or changed during the series`);
  const result = compare(before.report, after.report);
  checkPromotionResult(result, scenario, target, problems);
  return {
    scenario,
    result,
    geometryBackends: { base: baseKernels, candidate: candidateKernels },
  };
}

function checkPromotionResult(
  result: {
    comparable: boolean;
    base: { complete: number; medianP95: number | null; dispersion: { p95: number | null; p50: number | null } };
    candidate: { complete: number; medianP95: number | null };
  },
  scenario: UltraScenario,
  target: UltraScenario,
  problems: string[],
) {
  if (!result.comparable || result.base.complete !== 3 || result.candidate.complete !== 3)
    problems.push(`${scenario}: incomparable series`);
  else if (scenario === target) {
    const dispersion = result.base.dispersion;
    if (result.base.medianP95! - result.candidate.medianP95! <= dispersion.p95! - dispersion.p50!)
      problems.push(`${scenario}: improvement does not exceed baseline dispersion`);
  } else if (result.candidate.medianP95! > result.base.medianP95! * 1.05) {
    problems.push(`${scenario}: p95 regression exceeds 5%`);
  }
}
