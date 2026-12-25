import { chromium, type Browser, type Page } from "playwright-core";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { relative, join } from "node:path";
import { distribution } from "@arraona/engine";
import {
  checkScene,
  withDeadline,
  type BenchmarkReport,
  type BenchmarkRun,
  type ExternalCapture,
} from "../benchmark-report";

interface ScenarioOptions {
  address: string;
  scene: string;
  world: string | null;
  report: BenchmarkReport;
  mode: "external" | "profile";
  warmup: number;
  count: number;
}

export function failedRun(mode: "external" | "profile", reason: string, pose: unknown): BenchmarkRun {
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

export async function worldHash(root: string): Promise<string | null> {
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

export function integer(value: string | undefined, fallback: number, min: number): number {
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

export async function runScenario({
  address,
  scene,
  world,
  report,
  mode,
  warmup,
  count,
}: ScenarioOptions): Promise<BenchmarkRun> {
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
      const errors = trackErrors(page, address);
      await openScenario(page, address, scene, mode);
      report.conditions.backend = await rendererBackend(page);
      const result = await captureScenario(page, warmup, count, mode);
      pose = result.pose;
      if (errors.length) throw new Error(`Resource or page error: ${errors.join("; ")}`);
      if (result.mode === "profile") return result;
      return externalRun(result.values, pose);
    }, 90000);
  } catch (error) {
    return failedRun(mode, error instanceof Error ? error.message : String(error), pose);
  } finally {
    await browser?.close();
  }
}

function externalRun(values: number[], pose: unknown): BenchmarkRun {
  return {
    mode: "external",
    pose,
    capture: {
      complete: true,
      reason: null,
      intervals: distribution(values),
      overBudgetRatio: values.filter((value) => value > 1000 / 60).length / values.length,
    },
  };
}

function trackErrors(page: Page, address: string) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === new URL(address).origin && !url.pathname.startsWith("/mods/") && response.status() >= 400)
      errors.push(`${url.pathname}: HTTP ${response.status()}`);
  });
  return errors;
}

async function rendererBackend(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2");
    if (!gl) return "unavailable";
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return ext
      ? `${gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)} / ${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}`
      : `${gl.getParameter(gl.VENDOR)} / ${gl.getParameter(gl.RENDERER)}`;
  });
}
