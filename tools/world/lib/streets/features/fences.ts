// Fences, railings and free-standing walls of OpenStreetMap, cut where a road or a path goes through them.
import { cellAt, cellCentre, type CellId, type Fence, ORIGIN as MAP } from "@arraona/shared";
import { cacheOf, REACH } from "../../cell";
import { overpass } from "../sources/fetch";
import { round } from "../seams";
import { toEN } from "../sources/utm";

interface Raw {
  type: "node" | "way" | "relation";
  tags: Record<string, string>;
  geometry: { lat: number; lon: number }[];
}
type Point = [x: number, z: number];

/** The line is walked in steps this long, metres. */
const STEP = 0.5;
/** Half the opening left for a path, metres. */
const GATE = 2;
/** Pieces shorter than this are not worth a post, metres. */
const SHORT = 1.5;

const HEIGHT: Record<Fence["kind"], number> = { mesh: 2, rail: 2, wood: 1.1, guard: 0.75, wall: 2 };

function kindOf(tags: Record<string, string>): Fence["kind"] | undefined {
  if (tags.barrier === "guard_rail") return "guard";
  if (tags.barrier === "wall") return "wall";
  if (tags.barrier !== "fence") return undefined;
  if (/split_rail|wood|pole/.test(tags.fence_type ?? "")) return "wood";
  return /metal|railing|bars/.test(tags.fence_type ?? "") ? "rail" : "mesh";
}

const isPoint = (p: Point | undefined): p is Point => p !== undefined;
const project = (g: Raw["geometry"]): Point[] =>
  g.map((p) => {
    const [e, n] = toEN(p.lat, p.lon);
    return [e - MAP.e, MAP.n - n];
  });

/** The fences of a cell in its own coordinates. `closed` says where none may stand: on a carriageway, in a building. */
export async function loadFences(id: CellId, closed: (x: number, z: number) => boolean): Promise<Fence[]> {
  const c = cellCentre(id);
  const { elements } = (await overpass(`${cacheOf(id)}/osm.json`, [
    MAP.e + c.x - REACH,
    MAP.n - c.z - REACH,
    MAP.e + c.x + REACH,
    MAP.n - c.z + REACH,
  ])) as { elements: Raw[] };
  const lines = elements.filter((e) => e.type === "way" && e.tags);
  // Openings, by the square of GATE metres they lie in.
  const openings = new Set<number>();
  const key = (x: number, z: number) =>
    Math.round((x - c.x + REACH) / GATE) * 4096 + Math.round((z - c.z + REACH) / GATE);
  for (const { tags, geometry } of lines) {
    if (!tags.highway) continue;
    for (const [x, z] of walk(project(geometry)))
      for (const dx of [-GATE, 0, GATE]) for (const dz of [-GATE, 0, GATE]) openings.add(key(x + dx, z + dz));
  }
  const fences: Fence[] = [];
  for (const { tags, geometry } of lines) {
    const kind = kindOf(tags);
    if (!kind) continue;
    const height = Number.parseFloat(tags.height ?? "") || HEIGHT[kind];
    const free = ([x, z]: Point) => cellAt(x, z) === id && !openings.has(key(x, z)) && !closed(x - c.x, z - c.z);
    let run: Point[] = [];
    const end = () => {
      const corners = run.filter((p, i) => i === 0 || i === run.length - 1 || turns(run[i - 1]!, p, run[i + 1]!));
      if (run.length * STEP > SHORT)
        fences.push({ kind, path: corners.flatMap(([x, z]) => [round(x - c.x), round(z - c.z)]), height });
      run = [];
    };
    for (const p of walk(project(geometry))) {
      if (free(p)) run.push(p);
      else end();
    }
    end();
  }
  return fences;
}

/** Every corner of the line, and points between them. */
function walk(line: Point[]): Point[] {
  const out: (Point | undefined)[] = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const [[ax, az], [bx, bz]] = [line[i - 1]!, line[i]!];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / STEP));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out.filter(isPoint);
}

const turns = (a: Point, b: Point, c: Point) =>
  Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-4;
