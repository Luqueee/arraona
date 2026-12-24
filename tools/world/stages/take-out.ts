// Things that no rule places wrongly in general, but that stand in the way where they are: seen in the game, taken out by hand.
// Input and output: props.json and streets.json of a map that has been built.
//   WORLD_FOLDER=data/cache/world bun tools/world/stages/take-out.ts
import { cellAt, cellCentre, type PropsFile, type StreetsFile } from "@arraona/shared";

const MAP = process.env.WORLD_FOLDER ?? "public/world";
/** A thing this close to the place that was noted is the one that was meant, metres. */
const SAME = 0.5;
const PLACES: { what: "item" | "parked car"; x: number; z: number; why: string }[] = [
  { what: "item", x: 1811.6, z: 2055.3, why: "bin in the lane" },
  { what: "parked car", x: 1346.1, z: 685.6, why: "stands in the lane of Camí de Can Quadres" },
];

for (const { what, x, z, why } of PLACES) {
  const id = cellAt(x, z);
  const c = cellCentre(id);
  const path = `${MAP}/cells/${id}/${what === "item" ? "props" : "streets"}.json`;
  const file = Bun.file(path);
  if (!(await file.exists())) continue;
  const there = (o: { x: number; z: number }) => Math.hypot(o.x + c.x - x, o.z + c.z - z) < SAME;
  const data = (await file.json()) as PropsFile & StreetsFile;
  const list: { x: number; z: number }[] = what === "item" ? data.items : data.parking;
  const left = list.filter((o) => !there(o));
  if (left.length === list.length) continue;
  await Bun.write(path, JSON.stringify({ ...data, [what === "item" ? "items" : "parking"]: left }));
  console.log(`${id}: ${list.length - left.length} taken out at ${x}, ${z}: ${why}`);
}
