// Proves that neighbouring cells fit: same ground samples, same outlines, kind and height of ground along the border, no
// street that ends at it, no building stored twice or missing, no thing in two cells. `bun tools/world/checks/check-cells.ts`; exits
// with 1 when anything is off.
import {
  type BuildingsFile,
  CELL,
  cellAt,
  cellCentre,
  type CellId,
  type CellsFile,
  HALF,
  KERB,
  type PropsFile,
  readTerrain,
  type Ring,
  sampleTerrain,
  type StreetsFile,
  type Terrain,
  TERRAIN_MARGIN,
  TERRAIN_N,
} from "@arraona/shared";
import { bounds, Grid, inPolygon, type Polygon, ringDistance, wallDistance } from "../lib/buildings/geom";
import { MAP } from "../lib/cell";
import { closePits, nodesOf } from "../lib/pits";
import { DRIVABLE } from "../lib/streets/network";

interface Loaded {
  id: CellId;
  x: number;
  z: number;
  terrain: Terrain;
  streets: StreetsFile;
  buildings: BuildingsFile;
  props: PropsFile;
}

const { cells } = (await Bun.file(`${MAP}/cells.json`).json()) as CellsFile;
const loaded: Loaded[] = await Promise.all(
  cells.map(async ({ id }) => {
    const file = (name: string) => Bun.file(`${MAP}/cells/${id}/${name}`);
    return {
      id,
      ...cellCentre(id),
      terrain: readTerrain(await file("terrain.bin").arrayBuffer()),
      streets: (await file("streets.json").json()) as StreetsFile,
      buildings: (await file("buildings.json").json()) as BuildingsFile,
      props: (await file("props.json").json()) as PropsFile,
    };
  }),
);

/** No wheel may find a higher step than this on a border, metres. */
const STEP = 0.02;

const errors: string[] = [];
const cm = (v: number) => Math.round(v * 100) / 100;

const owners = new Map<string, CellId>();
for (const { id, buildings } of loaded)
  for (const ref of new Set(buildings.parts.map((p) => p.ref))) {
    if (owners.has(ref)) errors.push(`building ${ref} is in ${owners.get(ref)} and in ${id}`);
    owners.set(ref, id);
  }
for (const { id, x, z, props } of loaded)
  for (const p of [...props.trees, ...props.items])
    if (cellAt(p.x + x, p.z + z) !== id)
      errors.push(`${id}: a tree or thing at ${p.x}, ${p.z} belongs to another cell`);

/** An open ramp of an underground car park swallows whoever leaves the carriageway: none may be left beside a street. */
const VERGE = 15;
for (const { id, terrain, streets } of loaded) {
  const { ground, cuttings } = nodesOf(streets.surfaces, streets.ways, terrain, HALF);
  const roads = streets.surfaces.filter((s) => s.kind === "road");
  for (const { x, z, depth, area } of closePits(terrain, ground, cuttings).pits) {
    if (depth < 0 || Math.max(Math.abs(x), Math.abs(z)) > HALF) continue;
    if (roads.some((s) => inPolygon(s, x, z) || [s.ring, ...s.holes].some((r) => ringDistance(r, x, z) < VERGE)))
      errors.push(`${id}: a hole of ${depth.toFixed(1)} m and ${area} m² beside a street at ${x}, ${z}`);
  }
}

/** A car at 100 km/h may not feel where a bridge begins: no step and no kink, and road under its first metres. */
for (const { id, terrain, streets } of loaded)
  for (const { way, path, width, foot } of streets.decks ?? []) {
    if (foot) continue;
    const name = `${id}: bridge of way ${way}`;
    const point = (k: number) => [path[3 * k]!, path[3 * k + 1]!, path[3 * k + 2]!] as const;
    const last = path.length / 3 - 1;
    for (const [end, next] of [
      [0, 1],
      [last, last - 1],
    ] as const) {
      const [[x, y, z], [bx, by, bz]] = [point(end), point(next)];
      const length = Math.hypot(bx - x, bz - z);
      const [dx, dz] = [(bx - x) / length, (bz - z) / length];
      const slope = (by - y) / length;
      for (const r of [-width / 2 + 0.3, -width / 4, 0, width / 4, width / 2 - 0.3]) {
        const at = (s: number) => [x + dx * s - dz * r, z + dz * s + dx * r] as const;
        const step = Math.abs(sampleTerrain(terrain, ...at(0)) - y);
        if (step > 0.01) errors.push(`${name}: a step of ${(step * 100).toFixed(1)} cm at ${at(0).map(cm).join(", ")}`);
        const before = (y - sampleTerrain(terrain, ...at(-4))) / 4;
        if (Math.abs(slope - before) > 0.02)
          errors.push(
            `${name}: the slope changes from ${(before * 100).toFixed(1)} % to ${(slope * 100).toFixed(1)} % at ${at(0).map(cm).join(", ")}`,
          );
        for (const s of [0.4, -0.5]) {
          const [px, pz] = at(s);
          if (!streets.surfaces.some((p) => p.kind === "road" && inPolygon(p, px, pz)))
            errors.push(`${name}: no road at ${cm(px)}, ${cm(pz)}`);
        }
      }
    }
    for (let k = 0; k < last; k++) {
      const [[ax, ay, az], [bx, by, bz]] = [point(k), point(k + 1)];
      const length = Math.hypot(bx - ax, bz - az);
      for (let s = 0; s < length; s += 0.5)
        for (let r = -width / 2; r <= width / 2; r += 0.5) {
          const [x, z] = [ax + ((bx - ax) * s - (bz - az) * r) / length, az + ((bz - az) * s + (bx - ax) * r) / length];
          const over = sampleTerrain(terrain, x, z) - ay - ((by - ay) * s) / length;
          if (over > 0.01)
            errors.push(`${name}: the ground comes ${(over * 100).toFixed(1)} cm through it at ${cm(x)}, ${cm(z)}`);
        }
    }
  }

let pairs = 0;
loaded.forEach((a, i) => {
  for (const b of loaded.slice(i + 1)) {
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    if (Math.max(Math.abs(dx), Math.abs(dz)) > CELL) continue;
    pairs++;
    checkTerrain(a, b, dx, dz);
    if (dx === 0 || dz === 0) checkSide(a, b, dx, dz);
  }
});
console.log(`${loaded.length} cells, ${pairs} pairs of neighbours, ${errors.length} errors`);
if (errors.length) {
  console.error(errors.slice(0, 60).join("\n"));
  process.exitCode = 1;
}

function checkTerrain(a: Loaded, b: Loaded, dx: number, dz: number): void {
  const reach = HALF + TERRAIN_MARGIN;
  let different = 0;
  let worst = 0;
  for (let z = Math.max(-reach, dz - reach); z <= Math.min(reach, dz + reach); z++)
    for (let x = Math.max(-reach, dx - reach); x <= Math.min(reach, dx + reach); x++) {
      const p = a.terrain[(z + reach) * TERRAIN_N + x + reach]!;
      const q = b.terrain[(z - dz + reach) * TERRAIN_N + x - dx + reach]!;
      if (p === q) continue;
      different++;
      worst = Math.max(worst, Math.abs(p - q));
    }
  if (different) errors.push(`${a.id} | ${b.id}: ${different} ground samples differ, up to ${worst.toFixed(3)} m`);
}

/** Everything about one shared side, in coordinates along it. */
function checkSide(a: Loaded, b: Loaded, dx: number, dz: number): void {
  const axis = dx ? 0 : 1;
  const sign = Math.sign(dx || dz);
  const name = `${a.id} | ${b.id}`;
  const where = (t: number) => `${cm(t + (axis ? a.x : a.z))}`;

  /** Where the outlines of the surfaces meet the border. */
  const crossings = (c: Loaded, line: number): number[] => {
    const out = new Set<number>();
    for (const s of c.streets.surfaces)
      for (const r of [s.ring, ...s.holes])
        for (let k = 0; k < r.length; k += 2) if (r[k + axis] === line) out.add(r[k + 1 - axis]!);
    return [...out].sort((m, n) => m - n);
  };
  const [ours, theirs] = [crossings(a, sign * HALF), crossings(b, -sign * HALF)];
  // Two crossings centimetres apart are the tip of a needle, which one of the cells has dropped as a crumb.
  const lonely = (list: number[], other: number[]) =>
    list.filter((t, k) => {
      const needle = Math.min(t - (list[k - 1] ?? -Infinity), (list[k + 1] ?? Infinity) - t) < 0.03;
      return !needle && !other.some((u) => Math.abs(u - t) < 0.015);
    });

  /** What lies a hair inside the border at `t`, and how high. */
  const probe = (c: Loaded, line: number): ((t: number) => { what: string; y: number }) => {
    const inset = line - Math.sign(line) * 0.002;
    const near = c.streets.surfaces.filter((s) => {
      const box = bounds(s.ring);
      const [from, to] = axis ? [box.z0, box.z1] : [box.x0, box.x1];
      return from <= inset && to >= inset;
    });
    return (t) => {
      const [x, z] = axis ? [t, inset] : [inset, t];
      const s = near.find((p) => inPolygon(p, x, z));
      const kerb = s && s.kind !== "road" && s.kind !== "parking" ? KERB : 0;
      return { what: s ? `${s.kind} ${s.material}` : "building", y: sampleTerrain(c.terrain, x, z) + kerb };
    };
  };
  const [left, right] = [probe(a, sign * HALF), probe(b, -sign * HALF)];
  // An outline with the same ground on both sides of it is nothing that anybody could see.
  for (const [list, other, at, who] of [
    [ours, theirs, left, b.id],
    [theirs, ours, right, a.id],
  ] as const)
    for (const t of lonely(list, other))
      if (at(t - 0.02).what !== at(t + 0.02).what)
        errors.push(`${name}: an outline crosses the border at ${where(t)} but not in ${who}`);
  // Between two outlines nothing changes, so a few points of every stretch prove all of it.
  const cuts = [...new Set([-HALF, ...ours, ...theirs, HALF])].sort((m, n) => m - n);
  for (let k = 0; k + 1 < cuts.length; k++) {
    const [from, to] = [cuts[k]!, cuts[k + 1]!];
    if (to - from < 0.05) continue;
    const n = Math.ceil(to - from);
    for (let i = 0; i < n; i++) {
      const t = from + ((to - from) * (i + 0.5)) / n;
      const [l, r] = [left(t), right(t)];
      const step = Math.abs(l.y - r.y);
      if (l.what === r.what && step <= STEP) continue;
      const how =
        l.what === r.what ? `a step of ${(step * 100).toFixed(1)} cm on ${l.what}` : `${l.what} meets ${r.what}`;
      errors.push(`${name}: ${how} at ${where(t)}, stretch of ${(to - from).toFixed(2)} m`);
      break;
    }
  }

  /** Ends of streets on the border. */
  const ends = (c: Loaded, line: number) =>
    c.streets.ways.flatMap((w) =>
      [0, w.path.length - 2].flatMap((k) => (w.path[k + axis] === line ? [{ w, t: w.path[k + 1 - axis]! }] : [])),
    );
  const [out, back] = [ends(a, sign * HALF), ends(b, -sign * HALF)];
  for (const [list, other, who] of [
    [out, back, b.id],
    [back, out, a.id],
  ] as const)
    for (const { w, t } of list) {
      const twin = other.find((o) => o.w.id === w.id && o.t === t);
      const label = `${DRIVABLE.test(w.highway) ? "street" : "path"} ${w.id} ${w.name}`;
      if (!twin) errors.push(`${name}: ${label} ends at the border at ${where(t)}: it does not go on in ${who}`);
      else if (twin.w.oneway !== w.oneway) errors.push(`${name}: ${label} is one-way on one side only`);
    }

  /** Footprints of the other cell, against the ground of this one. */
  for (const [c, other, ox, oz] of [
    [a, b, dx, dz],
    [b, a, -dx, -dz],
  ] as const) {
    const grid = new Grid<Polygon>();
    for (const s of c.streets.surfaces) grid.add(bounds(s.ring), s);
    for (const p of other.buildings.parts) {
      const box = bounds(p.ring);
      const [x0, x1, z0, z1] = [box.x0 + ox, box.x1 + ox, box.z0 + oz, box.z1 + oz];
      if (x1 < -HALF || x0 > HALF || z1 < -HALF || z0 > HALF) continue;
      const ring: Ring = p.ring.map((v, k) => v + (k % 2 ? oz : ox));
      const holes = p.holes.map((h) => h.map((v, k) => v + (k % 2 ? oz : ox)));
      let covered = 0;
      let seen = 0;
      for (let z = Math.max(-HALF, z0) + 0.25; z < Math.min(HALF, z1); z += 0.5)
        for (let x = Math.max(-HALF, x0) + 0.25; x < Math.min(HALF, x1); x += 0.5) {
          // Welding moves walls up to a quarter of a metre from where the ground was cut.
          if (!inPolygon({ ring, holes }, x, z) || wallDistance({ ring, holes }, x, z) < 0.3) continue;
          seen++;
          for (const s of grid.query({ x0: x, x1: x, z0: z, z1: z })) if (inPolygon(s, x, z)) covered++;
        }
      if (covered > 4 && covered > seen * 0.05)
        errors.push(
          `${name}: ${c.id} has ground under ${(covered / 4).toFixed(0)} m² of building ${p.id} of ${other.id}`,
        );
    }
  }
}
