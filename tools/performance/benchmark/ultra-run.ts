import { chromium, type Browser } from "playwright-core";
import { captureRun, type CaptureRun, type Dataset } from "./ultra-iteration";
import { resolve, join } from "node:path";
import { cpus, hostname, platform, release, arch } from "node:os";
import { ULTRA_ROUTE_VERSION, ULTRA_SEED } from "../ultra-capture";
import { ULTRA_SCENARIOS, type UltraSeries } from "../ultra-report";
import { worldHash } from "./scenario";
const project = resolve(import.meta.dir, "../../..");
function validateOptions(options: Record<string, string>) {
  if (!options.url || !options.output || !options.revision || !["webgl2", "webgpu"].includes(options.renderer ?? ""))
    throw new Error(
      "Usage: run-ultra --url URL --revision LABEL --renderer webgl2|webgpu --output FILE [--base-url URL --base-output FILE --base-revision LABEL] [--root apps/web/build/client]",
    );
  if (options["base-url"] && (!options["base-output"] || !options["base-revision"] || !options["base-root"]))
    throw new Error("Interleaved capture requires --base-output, --base-revision and --base-root");
}

export async function runUltra(options: Record<string, string>) {
  validateOptions(options);
  const world = await worldHash(resolve(options.root ?? join(project, "apps/web/build/client")));
  if (!world) throw new Error("City world data is missing from production root");
  const baseWorld = options["base-url"] ? await worldHash(resolve(options["base-root"]!)) : null;
  if (options["base-url"] && !baseWorld) throw new Error("City world data is missing from baseline production root");
  const mode = options.profile === "true" ? "profile" : "external";
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const candidate = createSeries(options.revision!, { world, browser, options, mode });
  const base = options["base-url"] ? createSeries(options["base-revision"]!, { world, browser, options, mode }) : null;
  setBaselineWorld(base, baseWorld);
  const datasets = createDatasets(options, candidate, base);
  try {
    await captureAll({ browser, options, mode, base, candidate }, datasets);
  } finally {
    await browser.close();
  }
}

function setBaselineWorld(base: UltraSeries[] | null, world: string | null) {
  if (base) for (const entry of base) if (entry.scenario !== "track") entry.report.conditions.world = world;
}

async function captureAll(state: Omit<CaptureRun, "data" | "scenario" | "iteration">, datasets: Dataset[]) {
  for (let iteration = 0; iteration < 3; iteration++)
    for (const scenario of ULTRA_SCENARIOS)
      for (const data of datasets) await captureRun({ ...state, data, scenario, iteration });
}

interface SeriesContext {
  world: string;
  browser: Browser;
  options: Record<string, string>;
  mode: "profile" | "external";
}
function createSeries(revision: string, context: SeriesContext): UltraSeries[] {
  const { world, browser, options, mode } = context;
  return ULTRA_SCENARIOS.map((scenario) => ({
    scenario,
    report: {
      revision,
      conditions: {
        scene: scenario === "track" ? "track" : "city",
        world: scenario === "track" ? null : world,
        device: `${hostname()} ${platform()} ${release()} ${arch()} ${cpus()[0]?.model ?? "unknown"}`,
        browser: `Chrome ${browser.version()}`,
        backend: "unknown",
        graphicsApi: options.renderer!,
        quality: "ultra",
        viewport: "1440x900",
        drawingBuffer: "2880x1800",
        dpr: 2,
        car: "vallesa",
        timeOfDay: scenario === "city-night" ? 22 : 14,
        camera: "normal",
        mode,
        count: 600,
        warmup: 120,
        route: scenario === "track" ? "track" : "city-ferran-casablancas",
        routeVersion: ULTRA_ROUTE_VERSION,
        seed: ULTRA_SEED,
      },
      runs: [],
    },
    runs: [],
  }));
}

function createDatasets(options: Record<string, string>, candidate: UltraSeries[], base: UltraSeries[] | null) {
  return base
    ? [
        {
          series: base,
          url: options["base-url"]!,
          output: options["base-output"]!,
          root: options["base-root"]!,
        },
        {
          series: candidate,
          url: options.url!,
          output: options.output!,
          root: options.root ?? join(project, "apps/web/build/client"),
        },
      ]
    : [
        {
          series: candidate,
          url: options.url!,
          output: options.output!,
          root: options.root ?? join(project, "apps/web/build/client"),
        },
      ];
}
