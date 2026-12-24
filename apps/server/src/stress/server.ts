import { consola } from "consola";
import { z } from "zod";
import { serveCity } from "../global";

const duration = z.coerce.number().int().min(3).max(1800).default(10).parse(process.argv[2]);
process.env.ARRAONA_DB = ":memory:";
const server = await serveCity(process.argv[3] ?? "public", 2568);
const log = consola.withTag("stress");

function monitor() {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const { rss, heapUsed } = process.memoryUsage();
  let peak = rss;
  const lag: number[] = [];
  let previous = start;
  const timer = setInterval(() => {
    const now = performance.now();
    lag.push(Math.max(0, now - previous - 50));
    previous = now;
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 50);
  const sample = () => {
    const used = process.cpuUsage(cpu);
    const seconds = (performance.now() - start) / 1000;
    lag.sort((a, b) => a - b);
    const mb = (value: number) => (value / 1048576).toFixed(1);
    const memory = process.memoryUsage();
    log.info(
      `${seconds.toFixed(1)}s · Server CPU ${((used.user + used.system) / (seconds * 10000)).toFixed(1)}% of one core · RSS ${mb(rss)} → ${mb(memory.rss)} MiB · sampled peak ${mb(peak)} MiB · heap ${mb(heapUsed)} → ${mb(memory.heapUsed)} MiB`,
    );
    log.info(
      `Server timer lag (${lag.length} samples) · p95 ${lag[Math.ceil(lag.length * 0.95) - 1]?.toFixed(2)} ms · max ${lag.at(-1)?.toFixed(2)} ms`,
    );
    lag.length = 0;
  };
  const progress = setInterval(sample, 60000);
  return () => {
    clearInterval(progress);
    clearInterval(timer);
    if (lag.length) sample();
  };
}

try {
  let finish: ReturnType<typeof monitor> | undefined;
  const clients = Bun.spawn([process.execPath, `${import.meta.dir}/clients.ts`, String(duration)], {
    env: { ...process.env, BUN_JSC_logGC: process.env.ARRAONA_CLIENT_GC ?? "false" },
    stdout: "inherit",
    stderr: "inherit",
    ipc(message) {
      if (message === "start") finish = monitor();
      if (message === "stop") {
        finish?.();
        finish = undefined;
      }
    },
    timeout: (duration + 45) * 1000,
  });
  const code = await clients.exited;
  finish?.();
  if (code !== 0) throw new Error(`Load clients failed (${code})`);
} finally {
  await server.gracefullyShutdown(false);
}
