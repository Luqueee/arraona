import { distribution } from "@arraona/engine";
import type { CaptureReport } from "../../apps/web/src/app/engine/frame-capture";

export interface Conditions {
  scene: string;
  world: string | null;
  device: string;
  browser: string;
  backend: string;
  quality: string;
  viewport: string;
  dpr: number;
  car: string;
  timeOfDay: number;
  camera: string;
  mode: string;
  count: number;
  warmup: number;
  route?: string;
  routeVersion?: string;
  seed?: number;
  graphicsApi?: string;
  drawingBuffer?: string;
}
export function checkScene(scene: string, url: string) {
  if (new URL(url).searchParams.has("pista") !== (scene === "track"))
    throw new Error("Requested scene redirected to a different scene");
}

export async function withDeadline<T>(task: (expired: () => boolean) => Promise<T>, milliseconds: number): Promise<T> {
  const timeout = Promise.withResolvers<never>();
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    timeout.reject(new Error(`Capture timed out after ${milliseconds / 1000} seconds`));
  }, milliseconds);
  try {
    return await Promise.race([task(() => expired), timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}

export type ExternalCapture = Pick<CaptureReport, "complete" | "reason" | "intervals" | "overBudgetRatio">;
export type BenchmarkRun =
  | { mode: "profile"; capture: CaptureReport; pose: unknown }
  | { mode: "external"; capture: ExternalCapture; pose: unknown };

export interface BenchmarkReport {
  revision: string;
  conditions: Conditions;
  runs: BenchmarkRun[];
}

interface ComparisonReport {
  conditions: Conditions;
  runs: { complete: boolean; p95: number | null }[];
}

function invalidOptionalConditions(conditions: Record<string, unknown>) {
  return (
    ["route", "routeVersion", "graphicsApi", "drawingBuffer"].some(
      (key) => conditions[key] !== undefined && typeof conditions[key] !== "string",
    ) ||
    (conditions.seed !== undefined &&
      (typeof conditions.seed !== "number" || !Number.isSafeInteger(conditions.seed))) ||
    (conditions.mode !== "profile" && conditions.mode !== "external")
  );
}

function validateConditions(conditions: Record<string, unknown>) {
  const strings = ["scene", "device", "browser", "backend", "quality", "viewport", "car", "camera", "mode"];
  const numbers = ["dpr", "timeOfDay", "count", "warmup"];
  if (
    strings.some((key) => typeof conditions[key] !== "string") ||
    numbers.some((key) => typeof conditions[key] !== "number" || !Number.isFinite(conditions[key])) ||
    (conditions.world !== null && typeof conditions.world !== "string") ||
    invalidOptionalConditions(conditions)
  )
    throw new Error("Invalid benchmark conditions");
}

function comparisonRun(run: unknown, conditions: Record<string, unknown>): { complete: boolean; p95: number | null } {
  if (!run || typeof run !== "object") throw new Error("Invalid benchmark run");
  const entry = run as Record<string, unknown>;
  if (entry.mode !== undefined && entry.mode !== conditions.mode)
    throw new Error("Benchmark run mode does not match conditions");
  if (!entry.capture || typeof entry.capture !== "object") throw new Error("Invalid benchmark capture");
  const capture = entry.capture as Record<string, unknown>;
  return comparisonCapture(capture);
}

function comparisonCapture(capture: Record<string, unknown>): { complete: boolean; p95: number | null } {
  if (typeof capture.complete !== "boolean" || !capture.intervals || typeof capture.intervals !== "object")
    throw new Error("Invalid benchmark capture");
  const p95 = (capture.intervals as Record<string, unknown>).p95;
  if (p95 !== null && (typeof p95 !== "number" || !Number.isFinite(p95))) throw new Error("Invalid benchmark p95");
  return { complete: capture.complete, p95 };
}

/** Validate the fields comparison uses, including reports written before runs had a mode. */
function comparisonReport(value: unknown): ComparisonReport {
  if (!value || typeof value !== "object") throw new Error("Invalid benchmark report");
  const report = value as Record<string, unknown>;
  if (
    typeof report.revision !== "string" ||
    !report.conditions ||
    typeof report.conditions !== "object" ||
    !Array.isArray(report.runs)
  )
    throw new Error("Invalid benchmark report");
  const conditions = report.conditions as Record<string, unknown>;
  validateConditions(conditions);
  const runs = report.runs.map((run) => comparisonRun(run, conditions));
  return { conditions: conditions as unknown as Conditions, runs };
}

export function compare(baseValue: unknown, candidateValue: unknown, allowModeDifference = false) {
  const base = comparisonReport(baseValue);
  const candidate = comparisonReport(candidateValue);
  const keys: (keyof Conditions)[] = [
    "scene",
    "world",
    "device",
    "browser",
    "backend",
    "quality",
    "viewport",
    "dpr",
    "car",
    "timeOfDay",
    "camera",
    "mode",
    "count",
    "warmup",
    "route",
    "routeVersion",
    "seed",
    "graphicsApi",
    "drawingBuffer",
  ];
  const differences = keys
    .filter((key) => !(allowModeDifference && key === "mode") && base.conditions[key] !== candidate.conditions[key])
    .map((key) => ({ field: key, base: base.conditions[key], candidate: candidate.conditions[key] }));
  const summary = (report: ComparisonReport) => {
    const values = report.runs.flatMap((run) => (run.complete && run.p95 !== null ? [run.p95] : []));
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return {
      runs: report.runs.length,
      complete: values.length,
      medianP95: sorted.length ? (sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2) : null,
      dispersion: distribution(values),
    };
  };
  const before = summary(base),
    after = summary(candidate);
  const comparable = differences.length === 0 && before.complete > 0 && after.complete > 0;
  return {
    comparable,
    differences,
    base: before,
    candidate: after,
    improvementPercent:
      comparable && before.medianP95 !== 0 ? ((before.medianP95! - after.medianP95!) / before.medianP95!) * 100 : null,
  };
}
