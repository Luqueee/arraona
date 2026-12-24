import { type Distribution, distribution, FrameWindow } from "./frameStats";
import { type GpuReport, GpuTimer } from "./gpuTimer";
import { profile } from "./profile";
import { useGame } from "./state";

export interface CaptureReport {
  complete: boolean;
  reason: string | null;
  intervals: Distribution;
  overBudgetRatio: number;
  gpu: GpuReport;
  cpu: Record<string, { samples: number; totalMs: number }>;
}

interface Session {
  begin(gl: WebGL2RenderingContext): void;
  end(): void;
  abort(reason: string): void;
}

// Keep queries and samples out of the structured clone returned by state().
export let session: Session | undefined;

export async function capture(count: number): Promise<CaptureReport> {
  if (!profile || session) throw new Error("Frame capture unavailable or already active");
  if (!Number.isSafeInteger(count) || count < 1 || count > 100_000) throw new RangeError("Invalid frame count");
  const counters = profile;
  const frames = new FrameWindow();
  const before = structuredClone(counters);
  let gpu: GpuTimer | undefined;
  let samples = 0;
  const listeners = new AbortController();
  const { signal } = listeners;
  const { promise, resolve } = Promise.withResolvers<CaptureReport>();
  const unsubscribe = useGame.subscribe((next, prev) => {
    if (next.phase !== "playing" || next.quality !== prev.quality) finish("Game phase or quality changed");
  });
  const timeout = window.setTimeout(() => finish("Capture timed out"), 90_000);
  function finish(reason: string | null) {
    session = undefined;
    clearTimeout(timeout);
    unsubscribe();
    listeners.abort();
    const cpu: CaptureReport["cpu"] = {};
    for (const key of Object.keys(before) as (keyof typeof before)[]) {
      cpu[key] = {
        samples: counters[key].samples - before[key].samples,
        totalMs: counters[key].totalMs - before[key].totalMs,
      };
    }
    resolve({
      complete: reason === null,
      reason,
      cpu,
      ...frames.finish(),
      gpu: gpu?.finish() ?? { available: false, pending: 0, discarded: 0, omitted: 0, ms: distribution([]) },
    });
  }
  session = {
    begin(gl) {
      if (!gpu) {
        gpu = new GpuTimer(gl);
        gl.canvas.addEventListener("webglcontextlost", () => finish("WebGL context lost"), { signal });
        frames.push(performance.now());
        return;
      }
      samples = frames.push(performance.now());
      gpu.begin();
    },
    end() {
      if (!samples) {
        // Exclude the reference frame's CPU counters, just like its GPU work.
        for (const key of Object.keys(before) as (keyof typeof before)[]) Object.assign(before[key], counters[key]);
        return;
      }
      gpu!.end();
      if (samples === count) finish(null);
    },
    abort: finish,
  };
  const interrupt = () => finish("Page hidden or unfocused");
  window.addEventListener("blur", interrupt, { signal });
  document.addEventListener("visibilitychange", interrupt, { signal });
  if (useGame.getState().phase !== "playing" || document.hidden || !document.hasFocus()) finish("Gameplay not active");
  return promise;
}
