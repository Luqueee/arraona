import { chromium, type Browser, type Page } from "playwright-core";
import { createHash } from "node:crypto";
import { cpus, hostname, platform, release, arch } from "node:os";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { resolve, relative, join } from "node:path";
import { distribution } from "@arraona/engine";
import {
  evaluatePromotion,
  evaluateUltra,
  type UltraScenario,
  type UltraSeries,
  ULTRA_SCENARIOS,
} from "./ultra-report";
import { captureUltra, ULTRA_ROUTE_VERSION, ULTRA_SEED } from "./ultra-capture";
import {
  checkScene,
  compare,
  withDeadline,
  type BenchmarkReport,
  type BenchmarkRun,
  type ExternalCapture,
} from "./benchmark-report";

const project = resolve(import.meta.dir, "../..");
function failedRun(mode: "external" | "profile", reason: string, pose: unknown): BenchmarkRun {
  const capture: ExternalCapture = {
    complete: false,
    reason,
    intervals: distribution([]),
    overBudgetRatio: 0,
  };
  return mode === "external"
    ? { mode, capture, pose }
    : {
        mode,
        capture: {
          ...capture,
          cpu: {},
          gpu: {
            available: false,
            pending: 0,
            discarded: 0,
            omitted: 0,
            ms: distribution([]),
          },
        },
        pose,
      };
}

async function worldHash(root: string): Promise<string | null> {
  const world = join(root, "world");
  if (!(await Bun.file(join(world, "cells.json")).exists())) return null;
  const hash = createHash("sha256");
  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) {
        hash.update(relative(world, path));
        hash.update("\0");
        hash.update(await readFile(path));
      }
    }
  }
  await visit(world);
  return hash.digest("hex");
}

function integer(value: string | undefined, fallback: number, min: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min) throw new Error(`Invalid integer: ${value}`);
  return n;
}

async function openScenario(page: Page, address: string, scene: string, mode: "external" | "profile") {
  const url = new URL(address);
  if (scene === "track") url.searchParams.set("pista", "");
  if (mode === "profile") url.searchParams.set("perfil", "");
  await page.goto(url.href);
  checkScene(scene, page.url());
  await page.getByText("Conducir", { exact: true }).first().click();
  await page.waitForFunction(() => window.__arraona?.state().phase === "playing");
}

async function captureScenario(page: Page, warmup: number, count: number, mode: "external" | "profile") {
  return page.evaluate(
    async ({ warmup, count, mode }) => {
      const api = window.__arraona!;
      const valid = () => document.visibilityState === "visible" && document.hasFocus();
      for (let i = 0; i < warmup; i++) {
        await new Promise(requestAnimationFrame);
        if (!valid()) throw new Error("Warmup interrupted");
      }
      const state = api.state();
      const pose = {
        position: state.car.position,
        quaternion: state.car.quaternion,
        speed: state.car.speed,
        mode: state.mode,
        viewHeading: state.viewHeading,
      };
      if (mode === "profile") {
        if (!api.capture) throw new Error("Profile capture API is unavailable");
        return { mode, pose, capture: await api.capture(count) } as const;
      }
      const values: number[] = [];
      let previous = await new Promise<number>(requestAnimationFrame);
      for (let i = 0; i < count; i++) {
        const now = await new Promise<number>(requestAnimationFrame);
        if (!valid()) throw new Error("External capture interrupted");
        values.push(now - previous);
        previous = now;
      }
      if (api.state().phase !== "playing") throw new Error("External capture interrupted");
      return { mode, pose, values } as const;
    },
    { warmup, count, mode },
  );
}

async function runScenario(
  address: string,
  scene: string,
  world: string | null,
  report: BenchmarkReport,
  mode: "external" | "profile",
  warmup: number,
  count: number,
): Promise<BenchmarkRun> {
  let browser: Browser | undefined;
  let pose: unknown = null;
  try {
    return await withDeadline(async (expired) => {
      if (scene === "city" && !world) throw new Error("City world data is missing");
      browser = await chromium.launch({
        channel: "chrome",
        headless: true,
        args: ["--autoplay-policy=no-user-gesture-required"],
      });
      if (expired()) {
        await browser.close();
        throw new Error("Capture timed out after 90 seconds");
      }
      report.conditions.browser = browser.version();
      const context = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("response", (response) => {
        const url = new URL(response.url());
        if (url.origin === new URL(address).origin && !url.pathname.startsWith("/mods/") && response.status() >= 400)
          errors.push(`${url.pathname}: HTTP ${response.status()}`);
      });
      await openScenario(page, address, scene, mode);
      report.conditions.backend = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const gl = canvas?.getContext("webgl2");
        if (!gl) return "unavailable";
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        return ext
          ? `${gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)} / ${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}`
          : `${gl.getParameter(gl.VENDOR)} / ${gl.getParameter(gl.RENDERER)}`;
      });
      const result = await captureScenario(page, warmup, count, mode);
      pose = result.pose;
      if (errors.length) throw new Error(`Resource or page error: ${errors.join("; ")}`);
      if (result.mode === "profile") return result;
      return {
        mode: "external",
        pose,
        capture: {
          complete: true,
          reason: null,
          intervals: distribution(result.values),
          overBudgetRatio: result.values.filter((value) => value > 1000 / 60).length / result.values.length,
        },
      };
    }, 90000);
  } catch (error) {
    return failedRun(mode, error instanceof Error ? error.message : String(error), pose);
  } finally {
    await browser?.close();
  }
}

async function main(args: string[]) {
  const command = args.shift();
  const positional: string[] = [],
    options: Record<string, string> = {};
  while (args.length) {
    const arg = args.shift()!;
    if (!arg.startsWith("--")) positional.push(arg);
    else if (arg === "--external" || arg === "--allow-mode-difference") options[arg.slice(2)] = "true";
    else {
      const value = args.shift();
      if (!value || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
      options[arg.slice(2)] = value;
    }
  }
  if (command === "run-ultra") {
    if (!options.url || !options.output || !options.revision || !["webgl2", "webgpu"].includes(options.renderer ?? ""))
      throw new Error(
        "Usage: run-ultra --url URL --revision LABEL --renderer webgl2|webgpu --output FILE [--base-url URL --base-output FILE --base-revision LABEL] [--root apps/web/build/client]",
      );
    if (options["base-url"] && (!options["base-output"] || !options["base-revision"] || !options["base-root"]))
      throw new Error("Interleaved capture requires --base-output, --base-revision and --base-root");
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
    const createSeries = (revision: string): UltraSeries[] =>
      ULTRA_SCENARIOS.map((scenario) => ({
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
    const candidate = createSeries(options.revision);
    const base = options["base-url"] ? createSeries(options["base-revision"]!) : null;
    if (base) for (const entry of base) if (entry.scenario !== "track") entry.report.conditions.world = baseWorld;
    const datasets = base
      ? [
          {
            series: base,
            url: options["base-url"]!,
            output: options["base-output"]!,
            root: options["base-root"]!,
          },
          {
            series: candidate,
            url: options.url,
            output: options.output,
            root: options.root ?? join(project, "apps/web/build/client"),
          },
        ]
      : [
          {
            series: candidate,
            url: options.url,
            output: options.output,
            root: options.root ?? join(project, "apps/web/build/client"),
          },
        ];
    try {
      for (let iteration = 0; iteration < 3; iteration++)
        for (const scenario of ULTRA_SCENARIOS)
          for (const data of datasets) {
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
              if (
                url.origin === new URL(data.url).origin &&
                !url.pathname.startsWith("/mods/") &&
                response.status() >= 400
              )
                errors.push(`${url.pathname}: HTTP ${response.status()}`);
            });
            try {
              if (scenario !== "track") {
                const response = await context.request.get(new URL("/world/cells.json", data.url).href);
                const expected = await Bun.file(join(resolve(data.root), "world/cells.json")).text();
                if (!response.ok() || (await response.text()) !== expected)
                  throw new Error("Served world manifest differs from production root");
              }
              const captured = await withDeadline(
                () =>
                  captureUltra(page, data.url, scenario, options.renderer as "webgl2" | "webgpu", mode === "profile"),
                90000,
              );
              if (errors.length) throw new Error(`Resource or page error: ${errors.join("; ")}`);
              const firstPose = series.report.runs.find((run) => run.capture.complete)?.pose as
                | typeof captured.benchmark.checkpoints
                | undefined;
              if (
                firstPose &&
                (firstPose.length !== captured.benchmark.checkpoints.length ||
                  firstPose.some((point, index) => {
                    const other = captured.benchmark.checkpoints[index]!;
                    return (
                      point.tick !== other.tick ||
                      point.cell !== other.cell ||
                      Math.hypot(...point.position.map((value, axis) => value - (other.position[axis] ?? Infinity))) >
                        10
                    );
                  }))
              )
                throw new Error("Route diverged from the first repetition");
              const paired =
                base && data.series === candidate
                  ? base.find((item) => item.scenario === scenario)?.report.runs[iteration]
                  : undefined;
              if (paired?.capture.complete) {
                const reference = paired.pose as typeof captured.benchmark.checkpoints;
                if (
                  reference.length !== captured.benchmark.checkpoints.length ||
                  reference.some((point, index) => {
                    const other = captured.benchmark.checkpoints[index]!;
                    return (
                      point.tick !== other.tick ||
                      point.cell !== other.cell ||
                      Math.hypot(...point.position.map((value, axis) => value - (other.position[axis] ?? Infinity))) >
                        10
                    );
                  })
                )
                  throw new Error("Route diverged from paired baseline");
              }
              const evidenceDir = `${resolve(data.output)}.evidence`;
              await mkdir(evidenceDir, { recursive: true });
              const visualEvidence = ["exterior", "rear", "cockpit"].map((view) =>
                join(evidenceDir, `${scenario}-${iteration + 1}-${view}.png`),
              );
              await withDeadline(async () => {
                await page.evaluate(
                  async ({ position, heading, seed }) => {
                    const api = window.__arraona!;
                    api.startBenchmark!({ seed, inputs: [], checkpoints: [] });
                    await api.teleport(position[0], position[2], heading);
                    for (let i = 0; i < 30; i++) await new Promise(requestAnimationFrame);
                  },
                  { ...captured.visualStart, seed: ULTRA_SEED },
                );
                const settle = async () => {
                  await page.evaluate(async () => {
                    for (let i = 0; i < 30; i++) {
                      await new Promise(requestAnimationFrame);
                      if (
                        document.visibilityState !== "visible" ||
                        !document.hasFocus() ||
                        window.__arraona?.state().phase !== "playing"
                      )
                        throw new Error("Visual capture interrupted");
                    }
                  });
                };
                await settle();
                await page.screenshot({ path: visualEvidence[0] });
                await page.keyboard.down("KeyB");
                await settle();
                await page.screenshot({ path: visualEvidence[1] });
                await page.keyboard.up("KeyB");
                for (let i = 0; i < 3; i++) {
                  await page.keyboard.press("KeyC");
                  await settle();
                }
                await page.screenshot({ path: visualEvidence[2] });
              }, 30000);
              const oldAdapter = series.report.conditions.backend;
              if (oldAdapter !== "unknown" && oldAdapter !== captured.adapter)
                throw new Error("Graphics adapter changed");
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
    } finally {
      await browser.close();
    }
    return;
  }
  if (command === "evaluate-ultra" || command === "promote-ultra") {
    const expected = command === "evaluate-ultra" ? 1 : 2;
    if (positional.length !== expected)
      throw new Error(
        "Usage: evaluate-ultra CANDIDATE.json | promote-ultra BASE.json CANDIDATE.json --target track|city-day|city-night --interleaved true --visual-parity true --simulation-parity true [--output FILE]",
      );
    const candidate: UltraSeries[] = await Bun.file(positional[expected - 1]!).json();
    if (options.evidence) {
      const evidence: {
        scenario: UltraScenario;
        runs: { visualEvidence: string[]; simulationParity: boolean }[];
      }[] = await Bun.file(options.evidence).json();
      for (const entry of candidate) {
        const match = evidence.find((item) => item.scenario === entry.scenario);
        if (!match || match.runs.length !== entry.runs.length)
          throw new Error(`Missing evidence for ${entry.scenario}`);
        for (let index = 0; index < entry.runs.length; index++) {
          const supplied = match.runs[index]!;
          if (
            typeof supplied.simulationParity !== "boolean" ||
            !Array.isArray(supplied.visualEvidence) ||
            supplied.visualEvidence.length < 3 ||
            !(await Promise.all(supplied.visualEvidence.map((path) => Bun.file(path).exists()))).every(Boolean)
          )
            throw new Error(`Invalid evidence for ${entry.scenario} repetition ${index + 1}`);
          entry.runs[index]!.visualEvidence = supplied.visualEvidence;
          entry.runs[index]!.simulationParity = supplied.simulationParity;
        }
      }
    }
    for (const entry of candidate) {
      for (const [index, run] of entry.runs.entries()) {
        if (
          run.complete &&
          (run.visualEvidence.length < 3 ||
            !(await Promise.all(run.visualEvidence.map((path) => Bun.file(path).exists()))).every(Boolean))
        )
          throw new Error(`Missing visual evidence for ${entry.scenario} repetition ${index + 1}`);
      }
    }
    const visual = options["visual-parity"] === "true";
    const simulation = options["simulation-parity"] === "true";
    let result;
    if (command === "evaluate-ultra") result = evaluateUltra(candidate, visual, simulation);
    else {
      const target = options.target;
      if (target !== "track" && target !== "city-day" && target !== "city-night")
        throw new Error("Invalid target scenario");
      const base: UltraSeries[] = await Bun.file(positional[0]!).json();
      result = evaluatePromotion(
        base,
        candidate,
        target as UltraScenario,
        visual,
        simulation,
        options.interleaved === "true",
      );
    }
    const json = JSON.stringify(result, null, 2) + "\n";
    if (options.output) await Bun.write(options.output, json);
    else process.stdout.write(json);
    return;
  }
  if (command === "compare") {
    if (positional.length !== 2) throw new Error("Usage: compare BASE.json CANDIDATE.json [--output FILE]");
    const result = compare(
      await Bun.file(positional[0]!).json(),
      await Bun.file(positional[1]!).json(),
      options["allow-mode-difference"] === "true",
    );
    const json = JSON.stringify(result, null, 2) + "\n";
    if (options.output) await Bun.write(options.output, json);
    else process.stdout.write(json);
    return;
  }
  if (command !== "run" || !["track", "city"].includes(options.scene ?? "") || !options.revision || !options.output)
    throw new Error(
      "Usage: run --scene track|city --revision LABEL --output FILE [--root apps/web/build/client] [--repeat 3] [--count 600] [--warmup 120] [--external]",
    );
  const scene = options.scene!,
    root = resolve(options.root ?? join(project, "apps/web/build/client"));
  const repeat = integer(options.repeat, 3, 1),
    count = integer(options.count, 600, 1),
    warmup = integer(options.warmup, 120, 0);
  const external = options.external === "true";
  const world = scene === "city" ? await worldHash(root) : null;
  const report: BenchmarkReport = {
    revision: options.revision!,
    conditions: {
      scene,
      world,
      device: `${hostname()} ${platform()} ${release()} ${arch()} ${cpus()[0]?.model ?? "unknown"}`,
      browser: "unknown",
      backend: "unknown",
      quality: "high",
      viewport: "1280x720",
      dpr: 1,
      car: "vallesa",
      timeOfDay: 17.5,
      camera: "normal",
      mode: external ? "external" : "profile",
      count,
      warmup,
    },
    runs: [],
  };
  const server = Bun.spawn([process.execPath, "apps/server/src/play.ts", root, "0"], {
    cwd: project,
    stdout: "pipe",
    stderr: "inherit",
  });
  try {
    // The city websocket announces itself before the HTTP server is ready.
    const reader = server.stdout.pipeThrough(new TextDecoderStream()).getReader();
    let output = "";
    let address: string | undefined;
    while (!address) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Production server did not start");
      output += value;
      address = /^Arraona .*: (https?:\/\/\S+)\r?\n/m.exec(output)?.[1];
    }
    reader.releaseLock();
    for (let run = 0; run < repeat; run++) {
      const result = await runScenario(address, scene, world, report, external ? "external" : "profile", warmup, count);
      report.runs.push(result);
      if (!result.capture.complete) {
        console.error(result.capture.reason);
        process.exitCode = 1;
      }
      await Bun.write(options.output!, JSON.stringify(report, null, 2) + "\n");
    }
  } finally {
    server.kill();
    await server.exited;
  }
}

if (import.meta.main)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
