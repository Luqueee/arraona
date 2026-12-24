import { runtime, useGame } from "@arraona/shared";
import { useRace } from "~/shared/network";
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

export function observePlayers(canvas: HTMLCanvasElement) {
  if (new URLSearchParams(location.search).get("perfil") !== "console") return;
  const listeners = new AbortController();
  const { signal } = listeners;
  const report = (event: Event) => console.error("[Arraona]", event.type, snapshot(), event);
  window.addEventListener("error", report, { signal });
  window.addEventListener("unhandledrejection", report, { signal });
  canvas.addEventListener("webglcontextlost", report, { signal });
  canvas.addEventListener("webglcontextrestored", () => console.info("[Arraona] WebGL restored", snapshot()), {
    signal,
  });
  const stop = useRace.subscribe((next, prev) => {
    if (next.peers.length !== prev.peers.length) console.info("[Arraona] Players", snapshot());
  });
  let active: typeof session;
  const sample = async () => {
    if (session || document.hidden || !document.hasFocus() || useGame.getState().phase !== "playing") return;
    console.info("[Arraona] Telemetry", snapshot());
    const pending = capture(120);
    active = session;
    const result = await pending;
    active = undefined;
    if (signal.aborted) return;
    const { p50 } = result.intervals;
    console.info("[Arraona] Profile", {
      medianFps: p50 ? Math.round(1000 / p50) : null,
      frameMs: result.intervals,
      overBudgetRatio: result.overBudgetRatio,
      gpu: result.gpu,
      interrupted: result.reason,
    });
    console.table(
      Object.entries(result.cpu).map(([stage, { samples, totalMs }]) => ({
        stage,
        samples,
        meanMs: samples ? +(totalMs / samples).toFixed(3) : null,
      })),
    );
  };
  const timer = window.setInterval(sample, 5000);
  return () => {
    clearInterval(timer);
    stop();
    listeners.abort();
    if (active && active === session) active.abort("Canvas disposed");
  };
}
