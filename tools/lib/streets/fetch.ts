import { existsSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { toLatLon } from "./utm";

const UA = "arraona-pipeline/1.0 (open-data city model of Sabadell)";

/** Overpass answers 200 with a "remark" when a query times out halfway: such a body must never reach the cache. */
export async function overpass(
  path: string,
  bboxUtm: [number, number, number, number],
  what = "(node;way;relation;);out geom;",
): Promise<unknown> {
  if (existsSync(path)) return Bun.file(path).json();
  const [e0, n0, e1, n1] = bboxUtm;
  const corners = [toLatLon(e0, n0), toLatLon(e1, n0), toLatLon(e0, n1), toLatLon(e1, n1)];
  const lat = corners.map((c) => c[0]);
  const lon = corners.map((c) => c[1]);
  const box = [Math.min(...lat), Math.min(...lon), Math.max(...lat), Math.max(...lon)]
    .map((v) => v.toFixed(7))
    .join(",");
  const query = `[out:json][timeout:180][bbox:${box}];${what}`;
  const failures: string[] = [];
  for (const host of ["overpass-api.de", "overpass.kumi.systems", "overpass-api.de"]) {
    try {
      const res = await fetch(`https://${host}/api/interpreter`, {
        method: "POST",
        headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(240_000),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      const body = JSON.parse(text) as { elements?: unknown[]; remark?: string };
      if (!body.elements?.length || body.remark) throw new Error(body.remark ?? "empty response");
      await save(path, text);
      return body;
    } catch (cause) {
      failures.push(`${host}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }
  throw new Error(`Overpass failed\n${failures.join("\n")}`);
}

export async function download(path: string, url: string): Promise<string> {
  if (existsSync(path)) return path;
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  await save(path, await res.arrayBuffer());
  return path;
}

/** Other slices read the cache while we write it, so files appear whole or not at all. */
async function save(path: string, data: string | ArrayBuffer): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await Bun.write(tmp, data);
  await rename(tmp, path);
}
