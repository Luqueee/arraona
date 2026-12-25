import { buildBuildings, type Chunked } from "@arraona/engine";
import {
  type BuildingsFile,
  type GraphicsAuxFile,
  type GraphicsMesh,
  type StreetsFile,
  graphicsFingerprint,
  graphicsHierarchy,
  readTerrain,
} from "@arraona/shared";
import { CELL_ID, WORLD } from "../lib/cell";

const names = ["terrain.bin", "streets.json", "buildings.json"] as const;
const files = await Promise.all(
  names.map(async (name) => new Uint8Array(await Bun.file(`${WORLD}/${name}`).arrayBuffer())),
);
const source = Object.fromEntries(
  await Promise.all(files.map(async (bytes, i) => [names[i]!, await graphicsFingerprint(bytes)])),
) as GraphicsAuxFile["source"];
const terrain = readTerrain(files[0]!.buffer);
const streets = JSON.parse(new TextDecoder().decode(files[1])) as StreetsFile;
const buildings = JSON.parse(new TextDecoder().decode(files[2])) as BuildingsFile;
const builder = buildBuildings(buildings.parts, terrain, streets, []);
let step = builder.next();
while (!step.done) step = builder.next();
const meshes: GraphicsAuxFile["meshes"] = {};
for (const [kind, mesh] of Object.entries(step.value) as [keyof GraphicsAuxFile["meshes"], Chunked | null][]) {
  if (!mesh) continue;
  const position = mesh.attributes.find((attribute) => attribute.name === "position");
  if (!position) throw new Error(`${kind} has no position attribute`);
  const fingerprints = await Promise.all(
    [position.array, mesh.index, mesh.ranges, mesh.boxes].map(graphicsFingerprint),
  );
  meshes[kind] = { fingerprints, nodes: graphicsHierarchy(mesh.boxes) } satisfies GraphicsMesh;
}
const output: GraphicsAuxFile = { version: 1, cell: CELL_ID, source, meshes };
await Bun.write(`${WORLD}/graphics-aux.json`, JSON.stringify(output));
