import { CARS, engineProfile, type CarMod } from "@arraona/shared";
import { join } from "node:path";
import { readFileSync, existsSync, writeFileSync } from "node:fs";

export function checkedEngine(id: string, value: unknown, seen: Set<string>) {
  if (seen.has(id)) throw new Error(`${id}: duplicate engine`);
  const result = engineProfile.safeParse(value);
  if (!result.success) throw new Error(`${id}: invalid engine: ${result.error.message}`);
  if (result.data.id !== id) throw new Error(`${id}: wrong engine ${result.data.id}`);
  seen.add(id);
  return result.data;
}

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

export function generateEngines(root: string, local: boolean) {
  const seen = new Set<string>();
  for (const id of Object.keys(CARS)) checkedEngine(id, read(join(root, `packages/vehicles/engines/${id}.json`)), seen);
  const dirs = [join(root, "public/race-cars")];
  if (local && existsSync(join(root, "mods/catalog.json"))) dirs.push(join(root, "mods"));
  for (const dir of dirs) {
    const cars: CarMod[] = read(join(dir, "catalog.json"));
    for (const car of cars) {
      if (car.dynamics?.engine) throw new Error(`${car.id}: engine belongs in engine.json`);
      const engine = checkedEngine(car.id, read(join(dir, car.id, "engine.json")), seen);
      (car.dynamics ??= {}).engine = engine;
    }
    const output = join(dir, "cars.json");
    const contents = JSON.stringify(cars, null, 2) + "\n";
    writeChanged(output, contents);
  }
  return seen;
}

function writeChanged(output: string, contents: string) {
  if (!existsSync(output) || contents !== readFileSync(output, "utf8")) writeFileSync(output, contents);
}

if (import.meta.main) generateEngines(join(import.meta.dir, "../.."), !process.argv.includes("--public"));
