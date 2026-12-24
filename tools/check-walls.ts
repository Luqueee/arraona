// Looks for openings in the building volumes: runs the game's own wall builder over the buildings of a cell and
// walks every footprint boundary, asking at each point whether a wall or a touching neighbour closes it from the
// ground to the roof. Buildings of the neighbouring cells close walls too. `bun tools/check-walls.ts [cell] [--list]`;
// exits with 1 when an opening is larger than a slit. With `--mend` it first closes those beside a neighbour that
// stands a few centimetres off, and has to run again without it: that is the check.
import { existsSync } from "node:fs";
import {
  type BuildingPart,
  type BuildingsFile,
  HALF,
  readTerrain,
  type Ring,
  sampleTerrain,
  type StreetsFile,
} from "../app/game/contracts";
import { addPart, describeBuildings, emptySink } from "../app/game/world/buildings/build";
import { passagePlan } from "../app/game/world/buildings/passages";
import type { Chunked } from "../app/game/world/chunked";
import { buildGround, heightAt, heightsOf } from "../app/game/world/groundGeometry";
import { bounds, Grid, inPolygon, wallDistance } from "./lib/buildings/geom";
import { MAP, NEIGHBOURS, offsetOf, WORLD } from "./lib/cell";

/** Widest crack that counts as closed. */
const CRACK = 0.01;
/** Openings lower than this are rounding. */
const LOW = 0.02;
/** Square metres. Slits a centimetre or two wide are listed but nobody can see through them. */
const SLIT = 0.05;
/** Thickest parapet, whose end may close a railed side. */
const PARAPET_DEPTH = 0.2;
/** How far a neighbour or a displaced wall is searched to explain an opening. */
const NEAR = 0.45;

const { parts: own }: BuildingsFile = await Bun.file(process.env.BUILDINGS ?? `${WORLD}/buildings.json`).json();
/** The cell's own parts first, then those of its neighbours that come near one of them. */
const parts = own.slice();
const outer = own.reduce((reach, p) => p.ring.reduce((m, v) => Math.max(m, Math.abs(v)), reach), HALF) + 1;
for (const id of NEIGHBOURS) {
  const path = `${MAP}/cells/${id}/buildings.json`;
  if (!existsSync(path)) continue;
  const { x, z } = offsetOf(id);
  const move = (ring: Ring): Ring => ring.map((v, i) => v + (i % 2 ? z : x));
  for (const p of ((await Bun.file(path).json()) as BuildingsFile).parts) {
    const ring = move(p.ring);
    const b = bounds(ring);
    if (b.x0 < outer && b.x1 > -outer && b.z0 < outer && b.z1 > -outer)
      parts.push({
        ...p,
        ring,
        holes: p.holes.map(move),
        ...(p.passages && {
          passages: p.passages.map((opening) => ({
            ...opening,
            ring: move(opening.ring),
            holes: opening.holes.map(move),
          })),
        }),
      });
  }
}
const terrain = readTerrain(await Bun.file(`${WORLD}/terrain.bin`).arrayBuffer());
const streets: StreetsFile = await Bun.file(`${WORLD}/streets.json`).json();
const building = buildGround(terrain, streets);
let built = building.next();
while (!built.done) built = building.next();
const heights = heightsOf(built.value);
const drawn = built.value.mesh.terrain;
/** The ground as drawn; past the border, where the neighbouring cell draws it, as in the terrain. */
const groundAt = (x: number, z: number): number =>
  Math.max(Math.abs(x), Math.abs(z)) <= HALF ? heightAt(heights, x, z) : sampleTerrain(terrain, x, z);

/** Vertical quad: from (ax, az) to (bx, bz), bottom and both tops. */
type Quad = [ax: number, az: number, bx: number, bz: number, bottom: number, topA: number, topB: number];
interface Solid {
  quads: Quad[];
  /** Upright faces of boxes: parapet ends and the like. */
  faces: Quad[];
  /** Horizontal-ish triangles: nine coordinates each. */
  up: number[];
  down: number[];
}

let triangles = 0;

const arrayOf = (geometry: Chunked, name: string) => geometry.attributes.find((a) => a.name === name)!.array;

function readSolid(facade: Chunked | null, solid: Chunked | null): Solid {
  const out: Solid = { quads: [], faces: [], up: [], down: [] };
  if (facade) {
    const p = arrayOf(facade, "position");
    for (let i = 0; i < p.length; i += 12)
      out.quads.push([p[i]!, p[i + 2]!, p[i + 3]!, p[i + 5]!, p[i + 1]!, p[i + 10]!, p[i + 7]!]);
  }
  if (solid) {
    const p = arrayOf(solid, "position");
    const n = arrayOf(solid, "normal");
    const { index } = solid;
    for (let i = 0; i < index.length; i += 3) {
      const ny = n[index[i]! * 4 + 1]!;
      if (Math.abs(ny) < 40) {
        // Two triangles over four vertices in a row, laid out like the walls.
        const a = index[i]! * 3;
        if (index[i + 1] === index[i]! + 1 && index[i + 2] === index[i]! + 2 && index[i + 5] === index[i]! + 3)
          out.faces.push([p[a]!, p[a + 2]!, p[a + 3]!, p[a + 5]!, p[a + 1]!, p[a + 10]!, p[a + 7]!]);
        continue;
      }
      const list = ny > 0 ? out.up : out.down;
      for (let k = 0; k < 3; k++)
        list.push(p[index[i + k]! * 3]!, p[index[i + k]! * 3 + 1]!, p[index[i + k]! * 3 + 2]!);
    }
  }
  return out;
}

function columnHits(list: number[], x: number, z: number, sign: number, hits: { y: number; sign: number }[]) {
  for (let i = 0; i < list.length; i += 9) {
    const ax = list[i]!,
      az = list[i + 2]!,
      bx = list[i + 3]!,
      bz = list[i + 5]!,
      cx = list[i + 6]!,
      cz = list[i + 8]!;
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
    const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
    const w = 1 - u - v;
    if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
    hits.push({ y: u * list[i + 1]! + v * list[i + 4]! + w * list[i + 7]!, sign });
  }
}

/** Height up to which a part is solid at a point: things floating over the roof, such as handrails, are skipped. */
function closedTop(k: number, x: number, z: number): number {
  const hits: { y: number; sign: number }[] = [];
  columnHits(solids[k]!.up, x, z, 1, hits);
  columnHits(solids[k]!.down, x, z, -1, hits);
  for (const hit of hits) hit.y = Math.round(hit.y * 1000) / 1000;
  hits.sort((a, b) => b.y - a.y || a.sign - b.sign);
  let top = -Infinity;
  let depth = 0;
  for (const hit of hits) {
    if (depth === 0) top = hit.y;
    depth = Math.max(0, depth + hit.sign);
    if (depth === 0) top = -Infinity;
  }
  return top;
}

const solids: Solid[] = [];
const describe = describeBuildings(parts, drawn);
let step = describe.next();
while (!step.done) step = describe.next();
const buildings = step.value;
parts.forEach((part, i) => {
  const sink = emptySink();
  addPart(sink, part, buildings.get(part.ref)!, drawn, i);
  if (i < own.length)
    triangles += sink.facade.triangles + sink.solid.triangles + sink.rail.triangles + sink.detail.triangles;
  solids.push(readSolid(sink.facade.build(), sink.solid.build()));
});

const grid = new Grid<number>(4);
parts.forEach((p, i) => grid.add(bounds(p.ring), i));

interface Opening {
  part: BuildingPart;
  cause: "neighbour stands off" | "wall off its line" | "no wall";
  width: number;
  height: number;
  area: number;
  x: number;
  y: number;
  z: number;
}
const openings: Opening[] = [];
let boundary = 0;
let points = 0;

/** Point on the inner side of a wall, as deep as the part allows. */
function columnOf(k: number, x: number, z: number, nx: number, nz: number): number {
  for (const d of [0.012, 0.006, 0.02, 0.04])
    if (inPolygon(parts[k]!, x + nx * d, z + nz * d)) return closedTop(k, x + nx * d, z + nz * d);
  return -Infinity;
}

function checkEdge(i: number, ax: number, az: number, bx: number, bz: number, opening?: number) {
  const length = Math.hypot(bx - ax, bz - az);
  if (length < 1e-6) return;
  boundary += length;
  const ux = (bx - ax) / length;
  const uz = (bz - az) / length;
  const nx = -uz;
  const nz = ux;
  const near = [
    ...grid.query({
      x0: Math.min(ax, bx) - 0.5,
      x1: Math.max(ax, bx) + 0.5,
      z0: Math.min(az, bz) - 0.5,
      z1: Math.max(az, bz) + 0.5,
    }),
  ].filter((k) => k !== i);
  // A wall of the neighbour closes this one too where a wedge between them tapers off.
  const own = [i, ...near]
    .flatMap((k) => solids[k]!.quads)
    .filter((q) => {
      const l = Math.hypot(q[2] - q[0], q[3] - q[1]);
      if (((q[2] - q[0]) * ux + (q[3] - q[1]) * uz) / l < 0.95) return false;
      const t0 = (q[0] - ax) * ux + (q[1] - az) * uz;
      const t1 = (q[2] - ax) * ux + (q[3] - az) * uz;
      const off = (q[0] - ax) * nx + (q[1] - az) * nz;
      return t0 < length && t1 > 0 && Math.abs(off) < 3;
    });
  const cuts = [0, length];
  const cut = (x: number, z: number, reach: number) => {
    if (Math.abs((x - ax) * nx + (z - az) * nz) > reach) return;
    const t = (x - ax) * ux + (z - az) * uz;
    if (t > 0 && t < length) cuts.push(t);
  };
  for (const q of own) {
    cut(q[0], q[1], NEAR);
    cut(q[2], q[3], NEAR);
  }
  for (const k of near)
    for (const r of [parts[k]!.ring, ...parts[k]!.holes])
      for (let v = 0, w = r.length - 2; v < r.length; w = v, v += 2) {
        cut(r[v]!, r[v + 1]!, 1);
        // Where a slanted neighbour leaves the wall by more than a crack.
        const cv = (r[v]! - ax) * nx + (r[v + 1]! - az) * nz - CRACK;
        const cw = (r[w]! - ax) * nx + (r[w + 1]! - az) * nz - CRACK;
        if (cv > 0 === cw > 0) continue;
        const f = cv / (cv - cw);
        const t = (r[v]! + (r[w]! - r[v]!) * f - ax) * ux + (r[v + 1]! + (r[w + 1]! - r[v + 1]!) * f - az) * uz;
        if (t > 0 && t < length) cuts.push(t);
      }
  cuts.sort((a, b) => a - b);

  let last: (Opening & { end: number }) | null = null;
  for (let c = 0; c + 1 < cuts.length; c++) {
    const span = cuts[c + 1]! - cuts[c]!;
    if (span < CRACK) continue;
    // Long spans are sampled more than once: the terrain and pitched roofs vary along them.
    const count = Math.max(1, Math.ceil(span / 2));
    for (let s = 0; s < count; s++) {
      points++;
      const width = span / count;
      const t = cuts[c]! + width * (s + 0.5);
      const x = ax + ux * t;
      const z = az + uz * t;
      // The tip of a wedge thinner than a crack encloses nothing.
      if (!inPolygon(parts[i]!, x - nx * CRACK, z - nz * CRACK)) continue;
      const measured = columnOf(i, x, z, -nx, -nz);
      const top = measured > -Infinity ? measured : parts[i]!.y1;
      let free: [number, number][] = [
        [Math.max(groundAt(x + nx * 0.05, z + nz * 0.05) - 0.02, opening ?? -Infinity), top],
      ];
      if (free[0]![1] - free[0]![0] <= LOW) continue;
      const cover = (from: number, to: number) => {
        free = free
          .flatMap(([a, b]): [number, number][] =>
            to <= a || from >= b
              ? [[a, b]]
              : [
                  [a, Math.min(b, from)],
                  [Math.max(a, to), b],
                ],
          )
          .filter(([a, b]) => b - a > LOW);
      };
      let displaced = false;
      for (const q of own) {
        const l = Math.hypot(q[2] - q[0], q[3] - q[1]);
        const along = ((x - q[0]) * (q[2] - q[0]) + (z - q[1]) * (q[3] - q[1])) / l;
        if (along < -0.002 || along > l + 0.002) continue;
        const off = Math.abs((x - q[0]) * (q[3] - q[1]) - (z - q[1]) * (q[2] - q[0])) / l;
        if (off <= CRACK) cover(q[4], q[5] + (q[6] - q[5]) * (along / l) + 0.001);
        else if (off < 0.05) displaced = true;
      }
      for (const k of near)
        if (
          free.length &&
          (inPolygon(parts[k]!, x + nx * CRACK, z + nz * CRACK) || wallDistance(parts[k]!, x, z) <= CRACK)
        ) {
          const y = columnOf(k, x, z, nx, nz);
          cover(-Infinity, (y > -Infinity ? y : parts[k]!.y1) + 0.001);
        }
      // A face of this part just behind the boundary, met head-on, closes it as well.
      if (free.length)
        for (const q of solids[i]!.faces) {
          const qx = q[2] - q[0];
          const qz = q[3] - q[1];
          const d = qx * nz - qz * nx;
          if (qx * ux + qz * uz <= 0 || Math.abs(d) < 1e-6) continue;
          const along = ((x - q[0]) * nz - (z - q[1]) * nx) / d;
          const out = ((x - q[0]) * qz - (z - q[1]) * qx) / d;
          if (along < -0.01 || along > 1.01 || out > PARAPET_DEPTH || out < -PARAPET_DEPTH) continue;
          cover(q[4], q[5] + (q[6] - q[5]) * along + 0.001);
        }
      if (free.length === 0) {
        last = null;
        continue;
      }
      const height = free.reduce((h, [a, b]) => h + b - a, 0);
      let cause: Opening["cause"] = displaced ? "wall off its line" : "no wall";
      if (!displaced)
        for (const k of near)
          for (let d = 0.02; d < NEAR; d += 0.03)
            if (inPolygon(parts[k]!, x + nx * d, z + nz * d)) cause = "neighbour stands off";
      if (last && last.cause === cause && cuts[c]! + width * s - last.end < 1e-6) {
        last.width += width;
        last.height = Math.max(last.height, height);
        last.area += width * height;
        last.end += width;
      } else {
        last = {
          part: parts[i]!,
          cause,
          width,
          height,
          area: width * height,
          x,
          y: free[0]![0],
          z,
          end: cuts[c]! + width * (s + 1),
        };
        openings.push(last);
      }
    }
  }
}

own.forEach((p, i) => {
  if (p.passages?.length) {
    const plan = passagePlan(p);
    for (const edge of [...plan.edges, ...plan.holes]) checkEdge(i, edge.ax, edge.az, edge.bx, edge.bz, edge.opening);
  } else {
    for (const ring of [p.ring, ...p.holes])
      for (let v = 0; v < ring.length; v += 2) {
        const w = (v + 2) % ring.length;
        checkEdge(i, ring[v]!, ring[v + 1]!, ring[w]!, ring[w + 1]!);
      }
  }
});

console.log(
  `${own.length} parts, ${(boundary / 1000).toFixed(1)} km of walls, ${points} points, ${triangles} triangles`,
);
for (const cause of ["no wall", "neighbour stands off", "wall off its line"] as const) {
  const list = openings.filter((o) => o.cause === cause);
  const area = list.reduce((a, o) => a + o.area, 0);
  const tall = list.filter((o) => o.height > 0.5).length;
  console.log(
    `${cause.padEnd(21)} ${String(list.length).padStart(6)} openings, ${tall} over 0.5 m tall, ${new Set(list.map((o) => o.part.id)).size} parts, ${area.toFixed(1)} m2`,
  );
}
if (process.argv.includes("--list")) {
  openings.sort((a, b) => b.area - a.area);
  for (const o of openings.slice(0, 60))
    console.log(
      `${o.part.id} ${o.part.landmark ?? ""} | ${o.cause} | ${o.width.toFixed(3)} x ${o.height.toFixed(2)} m at ${o.x.toFixed(2)}, ${o.y.toFixed(2)}, ${o.z.toFixed(2)}`,
    );
}
if (process.argv.includes("--mend")) {
  // The edge says that the neighbour hides this wall. It goes down to where the opening begins instead.
  const gaps = openings.filter(
    (o) => o.area > SLIT / 2 && Math.min(o.width, o.height) < NEAR && o.cause !== "wall off its line",
  );
  for (const { part, x, y, z, width, height } of gaps) {
    let best = { distance: Infinity, edge: part.edges[0]! };
    let index = 0;
    for (const ring of [part.ring, ...part.holes])
      for (let v = 0; v < ring.length; v += 2, index++) {
        const w = (v + 2) % ring.length;
        const [ax, az, bx, bz] = [ring[v]!, ring[v + 1]!, ring[w]!, ring[w + 1]!];
        const along = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2 || 1);
        const t = Math.max(0, Math.min(1, along));
        const distance = Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z);
        if (distance < best.distance) best = { distance, edge: part.edges[index]! };
      }
    const where = `${part.id} at ${x.toFixed(2)}, ${z.toFixed(2)}: ${width.toFixed(3)} x ${height.toFixed(2)} m`;
    if (best.edge.lo <= Math.max(y + 0.02, part.y0)) {
      // The wall is there, but its parapet ends short of a corner that the map has twice, centimetres apart.
      const { ring } = part;
      const twice = part.edges.slice(0, ring.length / 2).findIndex((_, k) => {
        const [ax, az, bx, bz] = [
          ring[2 * k]!,
          ring[2 * k + 1]!,
          ring[(2 * k + 2) % ring.length]!,
          ring[(2 * k + 3) % ring.length]!,
        ];
        return Math.hypot(bx - ax, bz - az) < 0.05 && Math.hypot(ax - x, az - z) < 0.3;
      });
      if (twice < 0 || ring.length <= 6) {
        // The game ends the wall at the terrain, and the ground drawn beside it lies lower: the low roof in between goes up to it.
        const roof =
          height < NEAR &&
          own.find(
            (p) =>
              p !== part && p.roof.kind === "flat" && p.y1 < y + height && p.y1 > y - 1 && wallDistance(p, x, z) < 0.05,
          );
        if (roof) {
          roof.y1 = roof.roof.ridgeY = Math.ceil((y + height) * 100) / 100;
          console.log(`${where}: the roof of ${roof.id} goes up to ${roof.y1}`);
        } else console.log(`${where}: left as it is`);
        continue;
      }
      ring.splice(2 * twice, 2);
      part.edges.splice(twice, 1);
      console.log(`${where}: one of two corners in the same place taken out`);
      continue;
    }
    console.log(`${where}, its wall goes down from ${best.edge.lo} to ${y.toFixed(2)}`);
    best.edge.lo = Math.max(part.y0, Math.min(best.edge.lo, Math.floor(y * 100) / 100));
  }
  if (gaps.length) await Bun.write(`${WORLD}/buildings.json`, JSON.stringify({ parts: own } satisfies BuildingsFile));
  process.exit();
}
process.exit(openings.some((o) => o.area > SLIT) ? 1 : 0);
