import type { Page } from "playwright-core";
import { checkScene } from "./benchmark-report";
import { intervalMetrics, type UltraScenario } from "./ultra-report";
import {
  installCanvas,
  installSampler,
  installValidity,
  type BenchApi,
  type CaptureContext,
  type CaptureOptions,
} from "./ultra-browser";

// Carrer de Ferran Casablancas crosses the southern edge of cell 0_0 at x=-34.24.
const routes = {
  track: {
    start: null,
    inputs: [{ tick: 0, input: { forward: 1 } }],
    checkpoints: [0, 120, 240, 360, 480],
  },
  "city-day": {
    start: [-38.62, 475.6, 3.32],
    inputs: [{ tick: 0, input: { forward: 1 } }],
    checkpoints: [0, 120, 240, 360, 480],
  },
  "city-night": {
    start: [-38.62, 475.6, 3.32],
    inputs: [{ tick: 0, input: { forward: 1 } }],
    checkpoints: [0, 120, 240, 360, 480],
  },
} as const;

export const ULTRA_ROUTE_VERSION = "1";
export const ULTRA_SEED = 4721;

export async function captureUltra({
  page,
  address,
  scenario,
  renderer,
  profile = false,
}: {
  page: Page;
  address: string;
  scenario: UltraScenario;
  renderer: "webgl2" | "webgpu";
  profile?: boolean;
}) {
  const route = routes[scenario];
  const timeOfDay = scenario === "city-night" ? 22 : 14;
  await seedPage(page, timeOfDay);
  const url = new URL(address);
  url.searchParams.set("benchmark", "1");
  if (profile) url.searchParams.set("perfil", "");
  else url.searchParams.delete("perfil");
  url.searchParams.set("renderer", renderer);
  if (scenario === "track") url.searchParams.set("pista", "");
  else url.searchParams.delete("pista");
  await page.goto(url.href);
  checkScene(scenario === "track" ? "track" : "city", page.url());
  if (new URL(page.url()).href !== url.href) throw new Error("Benchmark URL redirected");
  await page.getByText("Conducir", { exact: true }).first().click();
  await page.waitForFunction(() => window.__arraona?.state().phase === "playing");
  await page.evaluate(installValidity);
  await page.evaluate(installCanvas);
  await page.evaluate(installSampler);
  const result = await page.evaluate(captureInPage, {
    route,
    renderer,
    timeOfDay,
    seed: ULTRA_SEED,
    profile,
    url: url.href,
  });
  validateRoute(result.benchmark, route, scenario);
  return { ...result, metrics: intervalMetrics(result.intervals) };
}

async function seedPage(page: Page, timeOfDay: number) {
  await page.addInitScript(
    ({ seed, time }) => {
      let state = seed >>> 0;
      Math.random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
      };
      localStorage.setItem(
        "arraona.preferences",
        JSON.stringify({
          quality: "ultra",
          automaticQuality: false,
          carId: "vallesa",
          modId: null,
          timeOfDay: time,
        }),
      );
    },
    { seed: ULTRA_SEED, time: timeOfDay },
  );
}

function validateRoute(
  benchmark: { seed?: number; checkpoints: { tick: number; position: number[]; cell: string }[] },
  route: (typeof routes)[UltraScenario],
  scenario: UltraScenario,
) {
  const cells = new Set(benchmark.checkpoints.map((checkpoint) => checkpoint.cell));
  if (
    benchmark.seed !== ULTRA_SEED ||
    benchmark.checkpoints.length !== route.checkpoints.length ||
    benchmark.checkpoints.some(
      (point, index) =>
        point.tick !== route.checkpoints[index] ||
        point.position.length !== 3 ||
        point.position.some((value) => !Number.isFinite(value)) ||
        !point.cell,
    ) ||
    (scenario !== "track" && cells.size < 2)
  )
    throw new Error("Route diverged or did not cross a city cell");
}

async function captureInPage(options: CaptureOptions) {
  const { route, renderer, timeOfDay, url } = options;
  const api = window.__arraona as BenchApi;
  if (!api.startBenchmark || !api.benchmarkState) throw new Error("Deterministic benchmark API unavailable");
  const helpers = window.__ultraCapture;
  const canvas = helpers.canvas(renderer);
  const context: CaptureContext = {
    api,
    canvas,
    renderer,
    adapter: canvas.dataset.rendererAdapter,
    url,
    timeOfDay,
    interrupted: false,
  };
  const interrupt = () => {
    context.interrupted = true;
  };
  window.addEventListener("blur", interrupt);
  window.addEventListener("resize", interrupt);
  document.addEventListener("visibilitychange", interrupt);
  if (route.start) await api.teleport(route.start[0], route.start[1], route.start[2]);
  const start = api.state();
  const visualStart = {
    position: start.car.position,
    heading: start.viewHeading,
  };
  const { intervals, capture } = await helpers.sample(context, options);
  const memory = helpers.memory();
  const benchmark = api.benchmarkState();
  return {
    visualStart,
    memory: helpers.snapshotMemory(memory),
    intervals,
    capture,
    benchmark,
    adapter: canvas.dataset.rendererAdapter ?? "unknown",
    geometryBackend: benchmark.geometryEffective ?? null,
    rendererReason: canvas.dataset.rendererReason ?? "",
  };
}
