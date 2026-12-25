import { z } from "zod";

import { assemble } from "./assemble";
import type { Reply } from "./model";
import { parseKn5 } from "./parse";
import { settings } from "./settings";

const modelPath = z
  .string()
  .regex(/^\/mods\/(?:[^/\\?#%:]+\/)*[^/\\?#%:]+\.kn5$/i)
  .refine((path) => !path.split("/").some((s) => s === "." || s === ".."));

async function get(path: string, optional = false) {
  const response = await fetch(path, { cache: "no-cache", mode: "same-origin", redirect: "error" });
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response;
}

async function read(path: string) {
  const response = (await get(path))!;
  const limit = 256 * 1024 * 1024;
  if (Number(response.headers.get("Content-Length")) > limit) throw new Error(`KN5 too large: ${path}`);
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > limit) throw new Error(`KN5 too large: ${path}`);
  return parseKn5(buffer);
}

self.onmessage = async ({ data }: MessageEvent<unknown>) => {
  try {
    const path = modelPath.parse(data);
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    const sidecar = await get(`${path}.json`, true);
    const config = settings.parse(sidecar ? await sidecar.json() : {});
    const [main, lod, shadow] = await Promise.all([
      read(path),
      config.lod ? read(folder + config.lod) : undefined,
      config.shadow && config.shadow !== config.lod ? read(folder + config.shadow) : undefined,
    ]);
    const result = await assemble(main, config, lod, shadow);
    const transfer = new Set<Transferable>();
    if (result.atlas) transfer.add(result.atlas);
    for (const { mesh } of result.parts) {
      transfer.add(mesh.positions.buffer);
      transfer.add(mesh.normals.buffer);
      transfer.add(mesh.uv.buffer);
      transfer.add(mesh.indices.buffer);
    }
    self.postMessage(result, { transfer: [...transfer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies Reply);
  }
};
