import { type CellId, type WorldData, readTerrain } from "@arraona/shared";
import { placeStreetFurniture } from "./props/street-furniture";

/** The buffers of a message, which move to the other thread instead of being copied. */
export function buffersIn(value: unknown, found = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(value)) found.add(value.buffer as ArrayBuffer);
  else if (Array.isArray(value)) for (const item of value) buffersIn(item, found);
  else if (value instanceof Map) for (const item of value.values()) buffersIn(item, found);
  else if (value && typeof value === "object") for (const item of Object.values(value)) buffersIn(item, found);
  return found;
}

export async function loadCell(id: CellId, signal: AbortSignal): Promise<WorldData> {
  const file = async (name: string) => {
    const path = `/world/cells/${id}/${name}`;
    const response = await fetch(path, { signal });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response;
  };
  const json = async (name: string) => (await file(name)).json();
  const [terrain, streets, buildings, props] = await Promise.all([
    file("terrain.bin").then((response) => response.arrayBuffer()),
    json("streets.json"),
    json("buildings.json"),
    json("props.json"),
  ]);
  placeStreetFurniture(id, props);
  return { terrain: readTerrain(terrain), streets, buildings, props } as WorldData;
}
