import { runtime, useGame } from "@arraona/shared";
import { diagnostics, useRace } from "~/shared/network";
import { capture, session } from "./frame-capture";

function snapshot() {
  const { phase, quality, carId } = useGame.getState();
  const { position, speed, rpm } = runtime.car;
  const nearby = useRace.getState().peers.map(({ car, carId }) => ({
    carId,
    metres: Math.round(Math.hypot(car.position[0] - position[0], car.position[2] - position[2])),
    kmh: Math.round(car.speed * 3.6),
  }));
  return { phase, quality, carId, kmh: Math.round(speed * 3.6), rpm: Math.round(rpm), nearby };
}

function logCpu(cpu: Awaited<ReturnType<typeof capture>>["cpu"]) {
  console.table(
    Object.entries(cpu).map(([stage, { samples, totalMs }]) => ({
      stage,
      samples,
      meanMs: samples ? +(totalMs / samples).toFixed(3) : null,
    })),
  );
}

function heapMiB() {
  const memory = "memory" in performance ? performance.memory : null;
  if (!memory || typeof memory !== "object" || !("usedJSHeapSize" in memory)) return null;
  return Math.round(Number(memory.usedJSHeapSize) / 1048576);
}

function watchErrors(canvas: HTMLCanvasElement, signal: AbortSignal, share: boolean) {
  const report = (event: Event) => {
    if (event.type === "webglcontextrestored") console.info("[Arraona] WebGL restored", snapshot());
    else console.error("[Arraona]", event.type, snapshot(), event);
    if (share) diagnostics.share({ kind: event.type });
  };
  window.addEventListener("error", report, { signal });
  window.addEventListener("unhandledrejection", report, { signal });
  canvas.addEventListener("webglcontextlost", report, { signal });
  canvas.addEventListener("webglcontextrestored", report, { signal });
}

export function observePlayers(canvas: HTMLCanvasElement) {
  const mode = new URLSearchParams(location.search).get("perfil");
  const share = mode === "compartir";
  if (!share && mode !== "console") return;
  const listeners = new AbortController();
  const { signal } = listeners;
  watchErrors(canvas, signal, share);
  const stop = useRace.subscribe((next, prev) => {
    if (next.peers.length !== prev.peers.length) console.info("[Arraona] Players", snapshot());
  });
  let active: typeof session;
  const sample = async () => {
    if (session || document.hidden || !document.hasFocus() || useGame.getState().phase !== "playing") return;
    console.info("[Arraona] Telemetry", snapshot());
    if (share) diagnostics.probeProfile();
    const pending = capture(120);
    active = session;
    const result = await pending;
    active = undefined;
    if (signal.aborted) return;
    const { p50 } = result.intervals;
    const medianFps = p50 ? Math.round(1000 / p50) : null;
    if (share && result.complete)
      diagnostics.share({
        kind: "profile",
        fps: medianFps,
        p95: result.intervals.p95,
        gpuP95: result.gpu.ms.p95,
        heapMiB: heapMiB(),
      });
    console.info("[Arraona] Profile", {
      medianFps,
      frameMs: result.intervals,
      overBudgetRatio: result.overBudgetRatio,
      gpu: result.gpu,
      interrupted: result.reason,
    });
    logCpu(result.cpu);
  };
  const timer = window.setInterval(sample, 5000);
  return () => {
    clearInterval(timer);
    stop();
    listeners.abort();
    if (active && active === session) active.abort("Canvas disposed");
  };
}
