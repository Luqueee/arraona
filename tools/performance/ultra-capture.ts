import type { Page } from "playwright-core";
import { checkScene } from "./benchmark-report";
import { intervalMetrics, type UltraScenario } from "./ultra-report";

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

export async function captureUltra(
  page: Page,
  address: string,
  scenario: UltraScenario,
  renderer: "webgl2" | "webgpu",
  profile = false,
) {
  const route = routes[scenario];
  const timeOfDay = scenario === "city-night" ? 22 : 14;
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
  const result = await page.evaluate(
    async ({ route, renderer, timeOfDay, seed, profile, url }) => {
      type BenchApi = NonNullable<Window["__arraona"]> & {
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
      const api = window.__arraona as BenchApi;
      if (!api.startBenchmark || !api.benchmarkState) throw new Error("Deterministic benchmark API unavailable");
      const canvas = document.querySelector("canvas");
      if (!canvas || canvas.dataset.rendererEffective !== renderer)
        throw new Error("Effective renderer differs from requested renderer");
      if (canvas.width !== 2880 || canvas.height !== 1800 || devicePixelRatio !== 2)
        throw new Error("Drawing buffer or DPR differs from Ultra conditions");
      const adapter = canvas.dataset.rendererAdapter;
      let interrupted = false;
      const interrupt = () => {
        interrupted = true;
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
      const valid = () =>
        !interrupted &&
        location.href === url &&
        document.visibilityState === "visible" &&
        document.hasFocus() &&
        api.benchmarkActive?.(timeOfDay) &&
        canvas.isConnected &&
        canvas.width === 2880 &&
        canvas.height === 1800 &&
        devicePixelRatio === 2 &&
        canvas.dataset.rendererEffective === renderer &&
        canvas.dataset.rendererAdapter === adapter;
      for (let i = 0; i < 120; i++) {
        await new Promise(requestAnimationFrame);
        if (!valid()) throw new Error("Warmup interrupted or conditions changed");
      }
      api.startBenchmark({
        seed,
        inputs: route.inputs,
        checkpoints: route.checkpoints,
      });
      const recording = profile ? api.capture?.(600) : null;
      if (profile && !recording) throw new Error("Missing frame profiler");
      const intervals: number[] = [];
      let previous = await new Promise<number>(requestAnimationFrame);
      for (let i = 0; i < 600; i++) {
        const now = await new Promise<number>(requestAnimationFrame);
        if (!valid()) throw new Error("Capture interrupted or conditions changed");
        intervals.push(now - previous);
        previous = now;
      }
      const capture = await recording;
      if (capture && !capture.complete) throw new Error(capture.reason ?? "Profiler interrupted");
      if (!valid()) throw new Error("Capture interrupted or conditions changed");
      const memory = (
        performance as Performance & {
          memory?: {
            usedJSHeapSize: number;
            totalJSHeapSize: number;
            jsHeapSizeLimit: number;
          };
        }
      ).memory;
      const benchmark = api.benchmarkState();
      return {
        visualStart,
        memory: memory
          ? {
              usedJSHeapSize: memory.usedJSHeapSize,
              totalJSHeapSize: memory.totalJSHeapSize,
              jsHeapSizeLimit: memory.jsHeapSizeLimit,
            }
          : null,
        intervals,
        capture,
        benchmark,
        adapter: canvas.dataset.rendererAdapter ?? "unknown",
        geometryBackend: benchmark.geometryEffective ?? null,
        rendererReason: canvas.dataset.rendererReason ?? "",
      };
    },
    { route, renderer, timeOfDay, seed: ULTRA_SEED, profile, url: url.href },
  );
  const cells = new Set(result.benchmark.checkpoints.map((checkpoint) => checkpoint.cell));
  if (
    result.benchmark.seed !== ULTRA_SEED ||
    result.benchmark.checkpoints.length !== route.checkpoints.length ||
    result.benchmark.checkpoints.some(
      (point, index) =>
        point.tick !== route.checkpoints[index] ||
        point.position.length !== 3 ||
        point.position.some((value) => !Number.isFinite(value)) ||
        !point.cell,
    ) ||
    (scenario !== "track" && cells.size < 2)
  )
    throw new Error("Route diverged or did not cross a city cell");
  return { ...result, metrics: intervalMetrics(result.intervals) };
}
