// Export the same ground meshes consumed by the web renderer, without modifying world data.
import { basename, resolve } from "node:path";
import { buildGround, buildLayers, geometryPositions } from "@arraona/engine";
import { cellCentre, readTerrain, type CellId, type PropsFile, type StreetsFile } from "@arraona/shared";

const [cellDirectory, output] = process.argv.slice(2);
if (!cellDirectory || !output)
  throw new Error("Usage: bun native/desktop/export-cell.ts <cell-directory> <output.json>");
const terrainFile = await Bun.file(resolve(cellDirectory, "terrain.bin")).arrayBuffer();
const terrain = readTerrain(terrainFile);
const streets = (await Bun.file(resolve(cellDirectory, "streets.json")).json()) as StreetsFile;
const cell = basename(resolve(cellDirectory));
if (!/^-?\d+_-?\d+$/.test(cell)) throw new Error("Expected a cell directory named x_z");
const { x, z } = cellCentre(cell as CellId);
const props: PropsFile = await Bun.file(resolve(cellDirectory, "props.json")).json();
const builder = buildGround(terrain, streets);
let step = builder.next();
while (!step.done) step = builder.next();
const layers = buildLayers({ streets, props }, step.value, x, -z);
let layer = layers.next();
while (!layer.done) layer = layers.next();
const parts: { material: string; positions: string; normals: string; indices: string }[] = [];
const encode = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
for (const [material, chunk] of layer.value) {
  const normals = chunk.attributes.find((attribute) => attribute.name === "normal");
  if (!(normals?.array instanceof Int16Array)) throw new Error(`Missing packed normals: ${material}`);
  parts.push({
    material,
    positions: encode(geometryPositions(chunk)),
    normals: encode(normals.array),
    indices: encode(chunk.index),
  });
}
await Bun.write(output, JSON.stringify({ version: 1, cell, parts }));
console.log(`Exported ${parts.length} web ground parts to ${output} (partial scene)`);
