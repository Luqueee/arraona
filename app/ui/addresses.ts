import type { AddressFile, AddressStreet, Placed } from "../game/contracts";
import type { MapStreet } from "./mapFile";

export interface Suggestion {
  /** "Carrer de Calderón, 10", a street or a building. */
  label: string;
  kind: "door" | "street" | "landmark";
  /** Name of the street it is on; empty for buildings. */
  street: string;
  x: number;
  z: number;
  /** The number asked for when there is no such door: not in the street, or past where the map ends. */
  missing: { number: string; reason: "absent" | "outside" } | null;
}

export interface Parking extends Placed {
  /** Street the car is left on, empty when it has no name. */
  street: string;
  /** No car can reach the door: this is the closest street that takes one. */
  detour: boolean;
  /** From the door, metres. */
  distance: number;
}

/** Share in-flight requests but allow the user to retry after a failed download. */
export function addressLoader(url: string) {
  let loading: Promise<AddressFile> | null = null;
  return (): Promise<AddressFile> => {
    loading ??= fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`addresses.json: HTTP ${response.status}`);
        return response.json() as Promise<AddressFile>;
      })
      .catch((cause: unknown) => {
        loading = null;
        throw cause;
      });
    return loading;
  };
}

export const loadAddresses = addressLoader("/world/addresses.json");

// ---------- words ----------

/** Street types in Catalan and Spanish, full and abbreviated, under one Catalan spelling. */
const TYPES = new Map(
  Object.entries({
    carrer: "carrer calle c cl cr",
    carrero: "carrero callejon cro",
    placa: "placa plaza pl pca plz",
    placeta: "placeta plazoleta pcta plta",
    avinguda: "avinguda avenida av avda avgda",
    passeig: "passeig paseo pg po",
    passatge: "passatge pasaje ptge psj pje",
    ronda: "ronda rda",
    rambla: "rambla rbla",
    carretera: "carretera ctra crta",
    travessia: "travessia travesia trv trav",
    via: "via",
    raval: "raval arrabal",
    raco: "raco rincon",
  }).flatMap(([type, spellings]) => spellings.split(" ").map((spelling) => [spelling, type] as const)),
);

/** Carry no meaning in an address: articles, prepositions and the city itself. */
const NOISE = new Set("de del dels d la el els les los las l en i y n num numero sabadell".split(" "));

/** Spanish for words that street and building names have in Catalan. */
const CATALAN = new Map(
  Object.entries({
    san: "sant",
    santo: "sant",
    iglesia: "esglesia",
    ayuntamiento: "ajuntament",
    mercado: "mercat",
    teatro: "teatre",
    museo: "museu",
    escuela: "escola",
    campanario: "campanar",
    fabrica: "fabrica",
    mayor: "major",
    once: "onze",
    septiembre: "setembre",
    nieves: "neus",
    cruces: "creus",
    angel: "angel",
    dr: "doctor",
    mn: "mossen",
  }),
);

/** Lower case without accents or punctuation; "20 B" and "20-b" read as "20b". */
function wordsOf(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f·]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b11(?= (?:de )?se[tp])/, "onze")
    .replace(/\b(\d+) ([a-z])\b/g, "$1$2")
    .trim()
    .split(" ")
    .map((word) => CATALAN.get(word) ?? word);
}

interface Name {
  type: string;
  /** What tells this name from the others; the type itself for a plain "Rambla". */
  core: string[];
}

const parsedNames = new Map<string, Name>();

/** For names in the data, which are few: each is taken apart once. */
function parseName(name: string): Name {
  const known = parsedNames.get(name);
  if (known) return known;
  const words = wordsOf(name).filter((word) => !NOISE.has(word));
  const type = TYPES.get(words[0]!) ?? "";
  const core = (type ? words.slice(1) : words).map((word) => TYPES.get(word) ?? word);
  const parsed = { type, core: core.length > 0 ? core : [type] };
  parsedNames.set(name, parsed);
  return parsed;
}

/** Edits between two words, counting swapped neighbours as one; anything above `limit` comes back as Infinity. */
function typos(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return Infinity;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let cost = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2]! + 1);
      next.push(cost);
    }
    before = row;
    row = next;
  }
  const count = row[b.length]!;
  return count <= limit ? count : Infinity;
}

const allowedTypos = (word: string) => (word.length >= 7 ? 2 : word.length >= 4 ? 1 : 0);

/** How well a typed word stands for a word of a name, 0 to 1. Words still being typed count too. */
function likeness(typed: string, word: string): number {
  if (typed === word) return 1;
  if (typed.length >= 2 && word.startsWith(typed)) return 0.9;
  const limit = allowedTypos(typed);
  const whole = typos(typed, word, limit);
  if (whole <= limit) return 1 - 0.2 * whole;
  if (typed.length < 5 || word.length <= typed.length) return 0;
  const start = typos(typed, word.slice(0, typed.length), 1);
  return start <= 1 ? 0.6 : 0;
}

// ---------- search ----------

interface Query {
  types: string[];
  core: string[];
  number: string;
}

function parseQuery(text: string): Query {
  const types: string[] = [];
  let core: string[] = [];
  let number = "";
  for (const word of wordsOf(text)) {
    if (/^\d/.test(word)) {
      // Later figures are the floor and the flat; five in a row, a postcode.
      if (!number && /^\d{1,4}[a-z]?$/.test(word)) number = word;
      continue;
    }
    if (word === "" || NOISE.has(word)) continue;
    const type = TYPES.get(word);
    if (type) types.push(type);
    else core.push(word);
  }
  // "carer calderon": a misspelt type, unless it is all there is ("calde" is no "calle").
  if (core.length > 1)
    core = core.filter((word, i) => {
      const meant =
        i === 0 && word.length >= 5 && [...TYPES].find(([t]) => t.length >= 5 && typos(word, t, 1) === 1);
      if (meant) types.push(meant[1]);
      return !meant;
    });
  return core.length > 0 ? { types, core, number } : { types: [], core: types, number };
}

/** 0 when some word of the query has no counterpart in the name. */
function score({ types, core }: Query, name: Name): number {
  const words = core.every((word) => word !== name.type) ? name.core : [name.type, ...name.core];
  let sum = 0;
  for (const typed of core) {
    const best = Math.max(...words.map((word) => likeness(typed, word)));
    if (best === 0) {
      // "santroc" for "sant roc", or the other way round.
      const joined = core.join("");
      return joined.length >= 5 && typos(joined, name.core.join(""), 1) <= 1 ? 1 : 0;
    }
    sum += best;
  }
  const typesFound = types.filter((type) => type === name.type || name.core.includes(type)).length;
  const covered = core.length + types.filter((type) => name.core.includes(type)).length;
  return sum / core.length + 0.25 * Math.min(1, covered / words.length) + (typesFound > 0 ? 0.3 : 0);
}

/** Two towns may have a street of the same name. */
const inTown = (label: string, { place }: AddressStreet) => (place ? `${label} (${place})` : label);

/** Whether the map ends just past a door, so that the street may go on. */
type IsLast = (x: number, z: number) => boolean;

function findDoor(street: AddressStreet, asked: string, isLast: IsLast): Suggestion {
  const suggest = ({ n, x, z }: AddressStreet["numbers"][number], reason?: "absent" | "outside"): Suggestion => ({
    label: inTown(`${street.name}, ${n}`, street),
    kind: "door",
    street: street.name,
    x,
    z,
    missing: reason ? { number: asked.toUpperCase(), reason } : null,
  });

  const { numbers } = street;
  const exact = numbers.find(({ n }) => n.toLowerCase() === asked);
  if (exact) return suggest(exact);

  const value = Number.parseInt(asked, 10);
  const sameSide = numbers.filter(({ n }) => (Number.parseInt(n, 10) - value) % 2 === 0);
  const side = sameSide.length > 0 ? sameSide : numbers;
  const nearest = side.reduce((best, door) =>
    Math.abs(Number.parseInt(door.n, 10) - value) < Math.abs(Number.parseInt(best.n, 10) - value) ? door : best,
  );
  const past = nearest === side[0] || nearest === side.at(-1);
  const cut = past && isLast(nearest.x, nearest.z);
  return suggest(nearest, cut && Number.parseInt(nearest.n, 10) !== value ? "outside" : "absent");
}

/** The door closest to the middle of all of them. */
function middleOf(street: AddressStreet): Suggestion {
  const { name, numbers } = street;
  let x = 0;
  let z = 0;
  for (const door of numbers) {
    x += door.x / numbers.length;
    z += door.z / numbers.length;
  }
  const middle = numbers.reduce((best, door) =>
    Math.hypot(door.x - x, door.z - z) < Math.hypot(best.x - x, best.z - z) ? door : best,
  );
  return { label: inTown(name, street), kind: "street", street: name, x: middle.x, z: middle.z, missing: null };
}

/** Best matches first. Understands Catalan and Spanish, abbreviations, missing accents and small typos. */
export function searchAddress(
  file: AddressFile,
  query: string,
  isLast: IsLast,
  limit = 6,
): Suggestion[] {
  const parsed = parseQuery(query);
  if (parsed.core.length === 0) return [];

  const found: { score: number; name: string; get: () => Suggestion }[] = [];
  for (const street of file.streets) {
    const points = score(parsed, parseName(`${street.name} ${street.place ?? ""}`));
    if (points > 0)
      found.push({
        score: points,
        name: street.name,
        get: () => (parsed.number ? findDoor(street, parsed.number, isLast) : middleOf(street)),
      });
  }
  for (const { name, x, z } of file.landmarks) {
    // Buildings have no doors to number, so a number means a street.
    const points = score(parsed, parseName(name)) - (parsed.number ? 0.5 : 0);
    if (points > 0.5)
      found.push({
        score: points,
        name,
        get: () => ({ label: name, kind: "landmark", street: "", x, z, missing: null }),
      });
  }
  return found
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ca"))
    .slice(0, limit)
    .map(({ get }) => get());
}

// ---------- parking ----------

/** Further than this from the door, the street's own carriageway no longer serves it, metres. */
const SAME_STREET_REACH = 60;
/** Kept free at both ends of a way, where the crossings are, or the edge of the map. */
const WAY_END = 12;

interface Spot {
  distance: number;
  along: number;
  /** Of the whole way. */
  length: number;
}

/** Distance from a point to a way and how far along it the closest spot is. */
function project(path: number[], x: number, z: number): Spot {
  let length = 0;
  let distance = Infinity;
  let along = 0;
  for (let i = 2; i < path.length; i += 2) {
    const x0 = path[i - 2]!;
    const z0 = path[i - 1]!;
    const dx = path[i]! - x0;
    const dz = path[i + 1]! - z0;
    const span = Math.hypot(dx, dz);
    if (span === 0) continue;
    const t = Math.min(1, Math.max(0, ((x - x0) * dx + (z - z0) * dz) / (span * span)));
    const d = Math.hypot(x0 + dx * t - x, z0 + dz * t - z);
    if (d < distance) {
      distance = d;
      along = length + span * t;
    }
    length += span;
  }
  return { distance, along, length };
}

/** Name of the closest street within `reach` metres, or nothing. */
export function nearestStreet(streets: readonly MapStreet[], x: number, z: number, reach: number): string {
  let name = "";
  for (const street of streets) {
    if (!street.name) continue;
    const { distance } = project(street.path, x, z);
    if (distance < reach) {
      reach = distance;
      name = street.name;
    }
  }
  return name;
}

/** The doors and the carriageways come from different sources: "Carrer de Capmany" is "Carrer de Campmany" in the other. */
function sameStreet(a: Name, b: Name): boolean {
  const left = a.core.join(" ");
  const right = b.core.join(" ");
  return a.type === b.type && (left === right || (left.length >= 7 && typos(left, right, 1) === 1));
}

/** Where to leave the car for a door: on its street if cars can use it, in the lane and direction the law asks for. */
export function placeOnRoad(
  streets: readonly MapStreet[],
  x: number,
  z: number,
  streetName: string,
): Parking | null {
  const wanted = streetName ? parseName(streetName) : null;
  let nearest: (Spot & { way: MapStreet }) | null = null;
  let own: (Spot & { way: MapStreet }) | null = null;
  for (const way of streets) {
    if (way.highway === "pedestrian" || way.highway === "service") continue;
    const spot = project(way.path, x, z);
    if (spot.distance < (nearest?.distance ?? Infinity)) nearest = { way, ...spot };
    if (wanted && spot.distance < (own?.distance ?? SAME_STREET_REACH) && sameStreet(parseName(way.name), wanted))
      own = { way, ...spot };
  }
  const chosen = own ?? nearest;
  if (!chosen) return null;

  const { way, length } = chosen;
  const margin = Math.min(WAY_END, length / 2);
  let left = Math.min(length - margin, Math.max(margin, chosen.along));
  let i = 2;
  let span = 0;
  for (; i < way.path.length; i += 2) {
    span = Math.hypot(way.path[i]! - way.path[i - 2]!, way.path[i + 1]! - way.path[i - 1]!);
    if (left <= span || i === way.path.length - 2) break;
    left -= span;
  }
  let dirX = (way.path[i]! - way.path[i - 2]!) / span;
  let dirZ = (way.path[i + 1]! - way.path[i - 1]!) / span;
  const roadX = way.path[i - 2]! + dirX * left;
  const roadZ = way.path[i - 1]! + dirZ * left;

  // The right-hand side of travel is (-dirZ, dirX). On two-way streets, face so that the door is on it.
  const doorOnRight = (x - roadX) * -dirZ + (z - roadZ) * dirX >= 0;
  let offset: number;
  if (way.oneway) offset = ((doorOnRight ? 1 : -1) * (way.width - way.width / Math.max(1, way.lanes))) / 2;
  else {
    if (!doorOnRight) {
      dirX = -dirX;
      dirZ = -dirZ;
    }
    offset = way.width / 4;
  }
  const carX = roadX - dirZ * offset;
  const carZ = roadZ + dirX * offset;
  return {
    x: carX,
    z: carZ,
    heading: Math.atan2(-dirX, -dirZ),
    street: way.name,
    detour: wanted !== null && !own,
    distance: Math.hypot(carX - x, carZ - z),
  };
}
