import { resolve, join } from "node:path";
import { cpus, hostname, platform, release, arch } from "node:os";
import type { BenchmarkReport } from "../benchmark-report";
import { integer, runScenario, worldHash } from "./scenario";
const project = resolve(import.meta.dir, "../../..");
export async function run(options: Record<string, string>) {
  if (!["track", "city"].includes(options.scene ?? "") || !options.revision || !options.output)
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
  await runServer({ root, scene, world, report, external, warmup, count, repeat, output: options.output! });
}
async function serverAddress(stdout: ReadableStream<string>) {
  // The city websocket announces itself before the HTTP server is ready.
  const reader = stdout.getReader();
  let output = "";
  let address: string | undefined;
  while (!address) {
    const { done, value } = await reader.read();
    if (done) throw new Error("Production server did not start");
    output += value;
    address = /^Arraona .*: (https?:\/\/\S+)\r?\n/m.exec(output)?.[1];
  }
  reader.releaseLock();
  return address;
}

async function runServer({
  root,
  scene,
  world,
  report,
  external,
  warmup,
  count,
  repeat,
  output,
}: {
  root: string;
  scene: string;
  world: string | null;
  report: BenchmarkReport;
  external: boolean;
  warmup: number;
  count: number;
  repeat: number;
  output: string;
}) {
  const server = Bun.spawn([process.execPath, "apps/server/src/play.ts", root, "0"], {
    cwd: project,
    stdout: "pipe",
    stderr: "inherit",
  });
  try {
    const address = await serverAddress(server.stdout.pipeThrough(new TextDecoderStream()));
    for (let run = 0; run < repeat; run++) {
      const result = await runScenario({
        address,
        scene,
        world,
        report,
        mode: external ? "external" : "profile",
        warmup,
        count,
      });
      report.runs.push(result);
      if (!result.capture.complete) {
        console.error(result.capture.reason);
        process.exitCode = 1;
      }
      await Bun.write(output, JSON.stringify(report, null, 2) + "\n");
    }
  } finally {
    server.kill();
    await server.exited;
  }
}
