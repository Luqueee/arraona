import { CARS, type CarMod } from "@arraona/shared";

// Keep local measurements out of the public build.
const root = `${import.meta.dir}/../..`;
const publicCars: CarMod[] = await Bun.file(`${root}/public/race-cars/cars.json`).json();
const modsFile = Bun.file(`${root}/mods/cars.json`);
const localCars: CarMod[] = (await modsFile.exists()) ? await modsFile.json() : [];
const publicIds = [...Object.keys(CARS), ...publicCars.map((car) => car.id)];
const localIds = localCars.map((car) => car.id);
const ids = [...publicIds, ...localIds];
if (new Set(ids).size !== ids.length) throw new Error("Duplicate car IDs in performance catalogs");

async function measure(id: string) {
  const child = Bun.spawn([process.execPath, `${root}/tests/vehicle/driving.ts`, id, "performance"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, errors, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exit !== 0) throw new Error(`${id} failed (${exit}): ${errors}`);
  const { sprint, top }: { sprint: number; top: number } = JSON.parse(output);
  if (!(sprint > 0 && top >= 100)) throw new Error(`Invalid measurements for ${id}: ${output}`);
  return { sprint, top };
}

async function save(path: string, cars: string[]) {
  const data: Record<string, { sprint: number; top: number }> = {};
  for (const id of cars) data[id] = await measure(id);
  await Bun.write(path, `${JSON.stringify(data, null, 2)}\n`);
}

await save(`${root}/public/race-cars/performance.json`, publicIds);
if (await modsFile.exists()) await save(`${root}/mods/performance.json`, localIds);
