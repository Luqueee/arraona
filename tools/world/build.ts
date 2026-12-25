// Builds the map and publishes it once every check has passed. `bun run world` builds all cells; with names, only those
// are surveyed and drawn again (`bun tools/world/build.ts 2_1 3_1`) and the rest is fitted to them. `--same-ground` keeps
// what tools/world/stages/geometry/terrain.ts and tools/world/stages/geometry/streets.ts have left in the cache, `--same-buildings` the published buildings of the
// cells that are not named and the published events, for when only the ground has changed. `--draft` stops before publishing: the result
// waits in data/cache/world/ and `--publish` publishes it later. WORLD_CELLS=0_0,1_0 leaves the other cells out.
// `--onto` adds the named cells to the published map: they and the published cells next to them are built, the others
// are taken over as they are (`bun tools/world/build.ts 0_-1 -1_0 --onto --draft`). The driving events stay the published ones.
import { cp, mkdir, rename, rm } from "node:fs/promises";
import { cellCentre, type CellId, type CellsFile, HALF } from "@arraona/shared";
import { cacheOf, CELLS } from "./lib/cell";

/** Each of these takes about 1.5 GB. */
const AT_ONCE = 2;
const PUBLISHED = "public/world";
const FOLDER = process.env.WORLD_FOLDER ?? "data/cache/world";
const FILES = ["terrain.bin", "streets.json", "buildings.json", "props.json"];

const asked = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const sameGround = process.argv.includes("--same-ground");
const unknown = asked.filter((id) => !CELLS.some((c) => c === id));
if (unknown.length) throw new Error(`No such cells: ${unknown.join(", ")}`);

const started = performance.now();
/** The cells that every tool started from here takes for the map. */
let mapped = process.env.WORLD_CELLS;
async function run(tool: string, ...args: string[]): Promise<void> {
  const process_ = Bun.spawn(["bun", `${import.meta.dir}/${tool}.ts`, ...args], {
    env: { ...process.env, WORLD_FOLDER: FOLDER, ...(mapped ? { WORLD_CELLS: mapped } : {}) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(process_.stdout).text(),
    new Response(process_.stderr).text(),
    process_.exited,
  ]);
  const minutes = ((performance.now() - started) / 60000).toFixed(1);
  console.log(`\n[${minutes} min] ${tool} ${args.join(" ")}\n${out}${err}`);
  if (code !== 0) throw new Error(`${tool} ${args.join(" ")} failed: nothing was published`);
}
async function runEach(tool: string, cells: CellId[]): Promise<void> {
  const queue = cells.slice();
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let id = queue.shift(); id; id = queue.shift()) await run(tool, id);
    }),
  );
}

/** Every check there is, on the files that would go out. The first that fails stops everything. */
async function verify(cells: CellId[], built: CellId[]): Promise<void> {
  mapped = cells.join();
  await run("checks/check-cells");
  await run("checks/check-streets");
  await run("checks/check-signs");
  await runEach("checks/check-walls", built);
  await run("stages/events", "--check");
}

/**
 * Publishing runs every check itself, whatever has run before: there is no way to put out what does not pass. The list
 * of cells goes last, so that the game never looks for a cell that is not there yet.
 */
async function publish(): Promise<void> {
  const { cells } = (await Bun.file(`${FOLDER}/cells.json`).json()) as CellsFile;
  const built = (await Bun.file(`${FOLDER}/built.json`).json()) as CellId[];
  await verify(
    cells.map((c) => c.id),
    built,
  );
  await run("stages/geometry/far");
  const before = process.argv.find((a) => a.startsWith("--before="))?.slice(9);
  if (before && new Date().toTimeString().slice(0, 5) >= before)
    throw new Error(`It is past ${before}: nothing was published`);
  await mkdir(`${PUBLISHED}/cells`, { recursive: true });
  for (const name of [
    ...built.map((id) => `cells/${id}`),
    "events.json",
    "addresses.json",
    "far.webp",
    "far.bin",
    ...((await Bun.file(`${FOLDER}/ground-ktx2/manifest.json`).exists()) ? ["ground-ktx2"] : []),
    "cells.json",
  ]) {
    const [from, to] = [`${FOLDER}/${name}`, `${PUBLISHED}/${name}`];
    await cp(from, `${to}.new`, { recursive: true });
    await rm(to, { recursive: true, force: true });
    await rename(`${to}.new`, to);
  }
  const area = (cells.length * (2 * HALF) ** 2) / 1e6;
  const megabytes = cells.reduce((s, c) => s + c.bytes, 0) / 1e6;
  console.log(
    `\npublished ${cells.length} cells, ${area} km², ${megabytes.toFixed(1)} MB in ${((performance.now() - started) / 60000).toFixed(1)} min`,
  );
}
if (process.argv.includes("--publish")) {
  await publish();
  process.exit();
}

const onto = process.argv.includes("--onto");
if (onto) {
  if (!asked.length) throw new Error("--onto needs the names of the cells to add");
  const published = ((await Bun.file(`${PUBLISHED}/cells.json`).json()) as CellsFile).cells.map((c) => c.id);
  mapped = CELLS.filter((id) => published.includes(id) || asked.includes(id)).join();
}
const only = mapped?.split(",");
if (!sameGround) {
  const redrawn = CELLS.filter((id) => (asked.length ? asked.includes(id) : !only || only.includes(id)));
  await runEach("stages/geometry/terrain", redrawn);
  await runEach("stages/geometry/streets", redrawn);
}
// Looked up now: the lines above may have drawn cells that did not exist when this started.
const cells: CellId[] = [];
for (const id of CELLS)
  if ((!only || only.includes(id)) && (await Bun.file(`${cacheOf(id)}/drawing.json`).exists())) cells.push(id);
const missing = CELLS.filter((id) => asked.includes(id) && !cells.includes(id));
if (missing.length) throw new Error(`Not drawn yet: ${missing.join(", ")}`);
/** These cells and those that share a side or a corner with them. */
const around = (ids: CellId[]): CellId[] => {
  const middles = ids.map(cellCentre);
  return cells.filter((id) => {
    const { x, z } = cellCentre(id);
    return middles.some((m) => Math.max(Math.abs(m.x - x), Math.abs(m.z - z)) <= 2 * HALF);
  });
};
const built = onto ? around(cells.filter((id) => asked.includes(id))) : cells;
await rm(FOLDER, { recursive: true, force: true });
await mkdir(FOLDER, { recursive: true });
await Bun.write(`${FOLDER}/built.json`, JSON.stringify(built));
/** The ground and the signs of a cell also depend on what lies around it, so that is drawn with it and then dropped. */
async function onBuilt(tool: string): Promise<void> {
  mapped = (onto ? around(built) : cells).join();
  await run(tool);
  mapped = cells.join();
}
await onBuilt("stages/geometry/join");
/** The published buildings, or those of another build: `--same-buildings=data/cache/world`. */
const same = process.argv.find((a) => a.startsWith("--same-buildings"));
const buildingsFrom = same?.split("=")[1] ?? PUBLISHED;
const drawnAgain: CellId[] = [];
for (const id of built) {
  const before = Bun.file(`${buildingsFrom}/cells/${id}/buildings.json`);
  if (same && !asked.includes(id) && (await before.exists()))
    await Bun.write(`${FOLDER}/cells/${id}/buildings.json`, before);
  else drawnAgain.push(id);
}
await runEach("stages/geometry/buildings", drawnAgain);
await onBuilt("stages/signs");
for (const id of cells) {
  if (built.includes(id)) continue;
  await rm(`${FOLDER}/cells/${id}`, { recursive: true, force: true });
  await cp(`${PUBLISHED}/cells/${id}`, `${FOLDER}/cells/${id}`, { recursive: true });
}
// Each cell keeps its distance to what the ones before it have placed.
for (const id of built) await run("stages/props", id);
await run("stages/take-out");
// One plate or zebra that cannot stay stops no cell: it is taken out, and the log says which.
await run("checks/check-signs", "--mend");
const sizes = cells.map((id) => ({
  id,
  bytes: FILES.reduce((sum, name) => sum + Bun.file(`${FOLDER}/cells/${id}/${name}`).size, 0),
}));
await Bun.write(`${FOLDER}/cells.json`, JSON.stringify({ cells: sizes } satisfies CellsFile));
for (const id of built) await run("checks/check-walls", id, "--mend");
await runEach("stages/map", built);
if (process.argv.includes("--graphics-aux")) await runEach("stages/graphics-aux", built);
if (process.argv.includes("--ktx2")) await run("stages/ground-ktx2");
await run("stages/geometry/addresses");
// New lines may come out worse than those that are driven already: with the published map they stay, and are proven again.
if (onto || same) await cp(`${PUBLISHED}/events.json`, `${FOLDER}/events.json`);
else await run("stages/events");
await run("stages/events", "--clear");

if (process.argv.includes("--draft")) {
  await verify(cells, built);
  console.log(`\nall checks passed; ${FOLDER} holds ${cells.join(", ")}`);
  process.exit();
}
await publish();
