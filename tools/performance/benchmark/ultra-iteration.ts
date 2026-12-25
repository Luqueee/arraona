import type { Browser, BrowserContext, Page } from "playwright-core";
import { resolve, join } from "node:path";
import { captureUltra } from "../ultra-capture";
import { withDeadline } from "../benchmark-report";
import type { UltraScenario, UltraSeries } from "../ultra-report";
import { failedRun } from "./scenario";
import { captureEvidence } from "./ultra-evidence";
import { checkRoutes } from "./ultra-routes";

export interface Dataset {
  series: UltraSeries[];
  url: string;
  output: string;
  root: string;
}
export interface CaptureRun {
  browser: Browser;
  data: Dataset;
  scenario: UltraScenario;
  iteration: number;
  options: Record<string, string>;
  mode: "profile" | "external";
  base: UltraSeries[] | null;
  candidate: UltraSeries[];
}
type Captured = Awaited<ReturnType<typeof captureUltra>>;
function recordCapture(series: UltraSeries, captured: Captured, visualEvidence: string[]) {
  const oldAdapter = series.report.conditions.backend;
  if (oldAdapter !== "unknown" && oldAdapter !== captured.adapter) throw new Error("Graphics adapter changed");
  series.report.conditions.backend = captured.adapter;
  const pose = captured.benchmark.checkpoints;
  series.report.runs.push(
    captured.capture
      ? { mode: "profile", pose, capture: captured.capture }
      : {
          mode: "external",
          pose,
          capture: {
            complete: true,
            reason: null,
            intervals: captured.metrics.intervals,
            overBudgetRatio: captured.metrics.overBudgetRatio,
          },
        },
  );
  series.runs.push({
    complete: true,
    reason: null,
    intervals: captured.intervals,
    visualEvidence,
    simulationParity: false,
    memory: captured.memory,
    geometryBackend: captured.geometryBackend,
  });
}
async function performCapture(state: CaptureRun, context: BrowserContext, page: Page, errors: string[]) {
  const { data, scenario, iteration, options, mode, base, candidate } = state;
  const series = data.series.find((item) => item.scenario === scenario)!;
  if (scenario !== "track") {
    const response = await context.request.get(new URL("/world/cells.json", data.url).href);
    const expected = await Bun.file(join(resolve(data.root), "world/cells.json")).text();
    if (!response.ok() || (await response.text()) !== expected)
      throw new Error("Served world manifest differs from production root");
  }
  const captured = await withDeadline(
    () =>
      captureUltra({
        page,
        address: data.url,
        scenario,
        renderer: options.renderer as "webgl2" | "webgpu",
        profile: mode === "profile",
      }),
    90000,
  );
  if (errors.length) throw new Error(`Resource or page error: ${errors.join("; ")}`);
  const paired =
    base && data.series === candidate
      ? base.find((item) => item.scenario === scenario)?.report.runs[iteration]
      : undefined;
  checkRoutes(series, captured.benchmark.checkpoints, paired);
  const visualEvidence = await captureEvidence(page, captured.visualStart, data.output, { scenario, iteration });
  recordCapture(series, captured, visualEvidence);
}
export async function captureRun(state: CaptureRun) {
  const { browser, data, scenario, mode } = state;
  const series = data.series.find((item) => item.scenario === scenario)!;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === new URL(data.url).origin && !url.pathname.startsWith("/mods/") && response.status() >= 400)
      errors.push(`${url.pathname}: HTTP ${response.status()}`);
  });
  try {
    await performCapture(state, context, page, errors);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    series.report.runs.push(failedRun(mode, reason, null));
    series.runs.push({
      complete: false,
      reason,
      intervals: [],
      visualEvidence: [],
      simulationParity: false,
    });
    process.exitCode = 1;
  } finally {
    await context.close();
  }
  await Bun.write(data.output, JSON.stringify(data.series, null, 2) + "\n");
}
