// Real doorway numbers and notable buildings of every published cell, for jumping to an address. Reads the map.json of
// the cells. `bun tools/world/stages/geometry/addresses.ts`
import { type AddressFile, type CellsFile, cellAt, cellCentre, ORIGIN } from "@arraona/shared";
import type { MapFile } from "@arraona/world";
import { CACHE, MAP, MAP_BOX, mapCache } from "../../lib/cell";

const WFS =
  "https://geoserver.ajsabadell.cat/geoserver/sbdwfs/ows?service=WFS&version=2.0.0&request=GetFeature" +
  "&outputFormat=application/json&srsName=EPSG:25831&typeNames=sbdwfs:";
const BBOX = `&bbox=${MAP_BOX.join()},urn:ogc:def:crs:EPSG::25831`;
const { cells } = (await Bun.file(`${MAP}/cells.json`).json()) as CellsFile;
const published = new Set(cells.map((c) => c.id));

interface Collection<P> {
  features: { geometry: { coordinates: [number, number] }; properties: P }[];
}

async function layer<P>(name: string, query: string, path: string): Promise<Collection<P>> {
  const file = Bun.file(path);
  if (await file.exists()) return (await file.json()) as Collection<P>;
  const response = await fetch(WFS + name + query);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const text = await response.text();
  // Parse before caching: the server sometimes closes the connection early, and a cut file would stick.
  const data = JSON.parse(text) as Collection<P>;
  await Bun.write(file, text);
  return data;
}

const PREFIXES: Record<string, string> = {
  "c.": "Carrer",
  "av.": "Avinguda",
  "pl.": "Plaça",
  "ptge.": "Passatge",
  "pg.": "Passeig",
  "rda.": "Ronda",
  "rbla.": "Rambla",
  "ctra.": "Carretera",
  "trv.": "Travessia",
  "bda.": "Baixada",
  "pda.": "Pujada",
  "pcta.": "Placeta",
  "rtda.": "Rotonda",
  "pgon.": "Polígon",
};

const doors = await layer<{ NUMCOM: string | null; CODVIA: number }>(
  "geo.sbd_via_numeros_postals",
  BBOX,
  mapCache("address-doors"),
);
const axes = await layer<{ NOMVIA: string; CODVIA: number }>(
  "geo.sbd_via_eix_carrer",
  "",
  `${CACHE}/address-axes.json`,
);

const names = new Map<number, string>();
const unknownPrefixes = new Set<string>();
for (const { properties } of axes.features) {
  const [first = "", ...rest] = properties.NOMVIA.trim().split(/\s+/);
  const full = PREFIXES[first.toLowerCase()];
  if (!full && first.endsWith(".")) unknownPrefixes.add(first);
  // The source writes "de l' Església" and leaves a few street types in lower case.
  const name = [full ?? first, ...rest].join(" ").replaceAll("' ", "'");
  names.set(properties.CODVIA, name.charAt(0).toUpperCase() + name.slice(1));
}

const streets = new Map<string, Map<string, { n: string; x: number; z: number }>>();
let unnamed = 0;
for (const { geometry, properties } of doors.features) {
  const name = names.get(properties.CODVIA);
  const n = properties.NUMCOM?.trim();
  if (!name || !n) {
    unnamed++;
    continue;
  }
  const [x, z] = [geometry.coordinates[0] - ORIGIN.e, ORIGIN.n - geometry.coordinates[1]];
  if (!published.has(cellAt(x, z))) continue;
  let numbers = streets.get(name);
  if (!numbers) streets.set(name, (numbers = new Map()));
  if (!numbers.has(n)) numbers.set(n, { n, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 });
}

const landmarks: { name: string; x: number; z: number; area: number }[] = [];
for (const { id } of cells) {
  const { x, z } = cellCentre(id);
  const map = (await Bun.file(`${MAP}/cells/${id}/map.json`).json()) as MapFile;
  landmarks.push(...map.landmarks.map((l) => ({ ...l, x: l.x + x, z: l.z + z })));
}

const result: AddressFile = {
  streets: [...streets]
    .map(([name, numbers]) => ({
      name,
      numbers: [...numbers.values()].sort((a, b) => a.n.localeCompare(b.n, "ca", { numeric: true })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ca")),
  landmarks: landmarks.sort((a, b) => b.area - a.area).map(({ name, x, z }) => ({ name, x, z })),
};
await Bun.write(`${MAP}/addresses.json`, JSON.stringify(result));

const total = result.streets.reduce((sum, street) => sum + street.numbers.length, 0);
console.log(`${result.streets.length} streets, ${total} doorways, ${unnamed} skipped without name or number`);
console.log(`${landmarks.length} notable buildings`);
console.log("unknown prefixes:", [...unknownPrefixes].join(" ") || "none");
