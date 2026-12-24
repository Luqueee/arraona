// Fits the cells together and publishes their ground: terrain.bin and streets.json of every cell that
// tools/world/stages/geometry/streets.ts has drawn. Always works on all of them, because a cell changes at its borders when a neighbour
// comes in. `bun tools/world/stages/geometry/join.ts [--draft]`; a draft goes to data/cache/cells/<cell>/draft/ and the game does not see it.
import { mkdir, rename } from "node:fs/promises";
import {
  cellAt,
  cellCentre,
  type CellId,
  type Fence,
  HALF,
  type Marking,
  type Placed,
  readTerrain,
  sampleTerrain,
  type Ring,
  type StreetsFile,
  type StreetWay,
  type Surface,
  type Terrain,
  TERRAIN_MARGIN,
  TERRAIN_N,
} from "@arraona/shared";
import { cacheOf, DRAWN as drawn, MAP, REACH } from "../../lib/cell";
import { closePits, levelGround, nodesOf } from "../../lib/pits";
import { GRID } from "../../lib/streets/sources/btm";
import {
  type DecksFile,
  markingsOffDecks,
  MEASURED,
  offDecks,
  type PlacedDeck,
  placeDeck,
  uncover,
} from "../../lib/streets/features/decks";
import { loadFences } from "../../lib/streets/features/fences";
import { DRIVABLE } from "../../lib/streets/network";
import { fillRings } from "../../lib/streets/sources/raster";
import { intersect, regionOf } from "../../lib/streets/region";
import { index } from "../../lib/streets/roads";
import {
  BAND,
  continueAcross,
  cutAway,
  cutTo,
  decided,
  type Drawing,
  round,
  splitSurfaces,
  touches,
} from "../../lib/streets/seams";
import { SLIDES_CELL, slideDecks } from "../../lib/streets/features/slides";
import { node, openLots, withoutCrumbs } from "../../lib/streets/surfaces";
import { clearOfLanes, clip } from "../../lib/streets/traffic";
import { validate } from "../../lib/streets/validate";
import { bedAt, bedsOf, loadWater, repaint, sheetsOf } from "../../lib/streets/features/water";

/** Markings and crossings are whole in every cell that they come this close to. */
const NEAR = 8;
/** Two drawings of one lane line, of one row of bays and of one parked car are never further apart than this. */
const SAME = { line: 0.6, bay: 0.35, place: 1.5, way: 4 };

type Crossing = StreetsFile["crossings"][number];

const drawings = new Map<CellId, Drawing>();
const grounds = new Map<CellId, Terrain>();
for (const id of drawn) {
  const drawing = (await Bun.file(`${cacheOf(id)}/drawing.json`).json()) as Drawing;
  drawings.set(id, {
    ...drawing,
    surfaces: openLots(
      drawing.surfaces,
      drawing.ways.filter((w) => DRIVABLE.test(w.highway)),
    ),
  });
  grounds.set(id, levelled(id, readTerrain(await Bun.file(`${cacheOf(id)}/terrain-raw.bin`).arrayBuffer())));
}
/** Bridges of each cell. Placing one also shapes the ground around it. */
const decks = new Map<CellId, PlacedDeck[]>();
const { roads, foot }: DecksFile = await Bun.file(MEASURED).json();
for (const m of roads) {
  const ground = grounds.get(m.cell);
  if (ground) decks.set(m.cell, [...(decks.get(m.cell) ?? []), placeDeck(m, ground)]);
}
const bodies = await loadWater(surveyed());
for (const body of bodies)
  body.each((x, z) => {
    let bed: number | undefined;
    for (const [id, ground] of grounds) {
      const c = cellCentre(id);
      const [column, row] = [x - c.x + REACH, z - c.z + REACH];
      if (Math.min(column, row) < 0 || Math.max(column, row) >= TERRAIN_N) continue;
      bed ??= bedAt(body, x, z);
      const i = row * TERRAIN_N + column;
      ground[i] = Math.min(ground[i]!, bed);
    }
  });
const isNeighbour = (a: CellId, b: CellId) => {
  const [p, q] = [cellCentre(a), cellCentre(b)];
  return a !== b && Math.max(Math.abs(p.x - q.x), Math.abs(p.z - q.z)) <= 2 * HALF;
};
/** The cell that decides at a point of the map: the first one that has it or is within the band around it. */
const deciderAt = (x: number, z: number): CellId | undefined => drawn.find((id) => touches(id, x, z, BAND));

/** The centre has none: its races and its traffic were set up without them. */
const UNFENCED: CellId = "0_0";
const fences = new Map<CellId, Fence[]>();
// One after the other: each needs a mask of its whole cell.
for (const id of drawn) fences.set(id, id === UNFENCED ? [] : await loadFences(id, noFence(id)));

const ways = joinWays();
const { crossings, parking, signals } = joinPlaces();
const markings = joinMarkings();
const files = new Map(drawn.map((id) => [id, fileOf(id)]));

const square = regionOf([[-HALF, -HALF, HALF, -HALF, HALF, HALF, -HALF, HALF]]);
let failed = false;
for (const [id, file] of files) {
  const footprints = intersect(regionOf(drawings.get(id)!.buildings.flat()), square);
  const { errors, summary } = validate(file, footprints, DRIVABLE);
  console.log(`\n${id}\n${summary}`);
  if (errors.length) {
    failed = true;
    console.error(errors.join("\n"));
  }
}
// The game may be running on the published files: a version that fails a check never replaces them.
const draft = failed || process.argv.includes("--draft");
for (const [id, file] of files) {
  const folder = draft ? `${cacheOf(id)}/draft` : `${MAP}/cells/${id}`;
  await mkdir(folder, { recursive: true });
  const terrain = terrainOf(id);
  // Deck cut-outs and joined lots can expose pits masked in the wider source drawing.
  const { ground, cuttings } = nodesOf(file.surfaces, file.ways, terrain, HALF);
  const closed = closePits(terrain, ground, cuttings);
  for (const pit of closed.pits) {
    if (pit.depth <= 0 || Math.max(Math.abs(pit.x), Math.abs(pit.z)) >= HALF - TERRAIN_MARGIN - 24) continue;
    for (let z = -24; z <= 24; z++)
      for (let x = -24; x <= 24; x++) {
        const i = (REACH + pit.z + z) * TERRAIN_N + REACH + pit.x + x;
        terrain[i] = Math.max(terrain[i]!, closed.terrain[i]!);
      }
  }
  for (const [name, data] of [
    ["terrain.bin", new Uint8Array(terrain.buffer)],
    ["streets.json", JSON.stringify(file)],
  ] as const) {
    await Bun.write(`${folder}/${name}.tmp`, data);
    await rename(`${folder}/${name}.tmp`, `${folder}/${name}`);
  }
  console.log(`${folder}: terrain.bin and streets.json written`);
}
process.exitCode = failed ? 1 : 0;

/** The ground as it is before any water is dug into it, at whole metres of the map. */
function surveyed(): (x: number, z: number) => number | undefined {
  const copies = [...grounds].map(([id, ground]) => ({ ...cellCentre(id), ground: ground.slice() }));
  return (x, z) => {
    for (const c of copies) {
      const [column, row] = [x - c.x + REACH, z - c.z + REACH];
      if (Math.min(column, row) >= 0 && Math.max(column, row) < TERRAIN_N) return c.ground[row * TERRAIN_N + column];
    }
    return undefined;
  };
}

function levelled(id: CellId, raw: Terrain): Terrain {
  const { surfaces, ways } = drawings.get(id)!;
  const { terrain, pits } = levelGround(raw, surfaces, ways);
  // The concrete access across the retaining bank at Pujada de la Salut follows a ramp,
  // not the LiDAR step in the bank. Tie both ends to the surveyed junctions.
  for (const way of ways) {
    let ax: number, az: number, bx: number, bz: number;
    if (way.id === 1246098278) {
      ax = way.path[0]!;
      az = way.path[1]!;
      bx = way.path.at(-2)!;
      bz = way.path.at(-1)!;
    } else if (way.id === 279011581 && id === "-1_0") {
      // The ground survey dips below Andreu Nin. Join the two surveyed lips, not the floor.
      ax = -426.76;
      az = -315.92;
      bx = -430.17;
      bz = -350.87;
    } else continue;
    const dy = sampleTerrain(terrain, bx, bz) - sampleTerrain(terrain, ax, az);
    const y = sampleTerrain(terrain, ax, az);
    const dx = bx - ax,
      dz = bz - az;
    const margin = way.width / 2 + 5;
    for (let z = Math.floor(Math.min(az, bz) - margin); z <= Math.max(az, bz) + margin; z++)
      for (let x = Math.floor(Math.min(ax, bx) - margin); x <= Math.max(ax, bx) + margin; x++) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
        const distance = Math.hypot(x - ax - dx * t, z - az - dz * t);
        const blend = Math.min(1, Math.max(0, (margin - distance) / 4));
        const i = (z + REACH) * TERRAIN_N + x + REACH;
        terrain[i] = terrain[i]! + (y + dy * t - terrain[i]!) * blend;
      }
  }
  console.log(`${id}: ${pits.length} pits and mounds levelled, ${pits.reduce((sum, p) => sum + p.area, 0)} m²`);
  return terrain;
}

/** Every sample comes from the cell that decides there, so files that overlap agree to the last bit. */
function terrainOf(id: CellId): Terrain {
  const centre = cellCentre(id);
  const own = grounds.get(id)!;
  const out = own.slice();
  const others = drawn.filter((other) => isNeighbour(other, id));
  for (let r = 0; r < TERRAIN_N; r++)
    for (let c = 0; c < TERRAIN_N; c++) {
      const inner = TERRAIN_MARGIN + BAND;
      if (r > inner && c > inner && r < TERRAIN_N - 1 - inner && c < TERRAIN_N - 1 - inner) continue;
      const [x, z] = [centre.x + c - REACH, centre.z + r - REACH];
      // Off the map nobody decides: the first cell that has seen the ground does.
      const from =
        deciderAt(x, z) ??
        [...others, id]
          .sort((a, b) => drawn.indexOf(a) - drawn.indexOf(b))
          .find((o) => touches(o, x, z, TERRAIN_MARGIN));
      if (!from || from === id) continue;
      const other = cellCentre(from);
      out[r * TERRAIN_N + c] = grounds.get(from)![(z - other.z + REACH) * TERRAIN_N + (x - other.x + REACH)]!;
    }
  return out;
}

/** Fences stand a little off the carriageway and outside buildings. */
function noFence(id: CellId): (x: number, z: number) => boolean {
  const taken = new Uint8Array(GRID * GRID).fill(1);
  for (const s of drawings.get(id)!.surfaces)
    if (s.kind !== "road") fillRings([s.ring, ...s.holes], (i) => (taken[i] = 0));
  return (x, z) => [0, 0.4, -0.4].some((dx) => [0, 0.4, -0.4].some((dz) => taken[index(x + dx, z + dz)] !== 0));
}

function fileOf(id: CellId): StreetsFile {
  const centre = cellCentre(id);
  const local = (x: number, z: number): [number, number] => [round(x - centre.x), round(z - centre.z)];
  const place = <T extends Placed>(p: T): T => {
    const [x, z] = local(p.x, p.z);
    return { ...p, x, z };
  };
  const inside = (p: Placed) => cellAt(p.x, p.z) === id;
  const bridges = decks.get(id) ?? [];
  const lines = markings
    .filter((m) => samples(m.path, 1).some(([x, z]) => touches(id, x, z, NEAR)))
    .map((m) => ({ ...m, path: pairs(m.path).flatMap(([x, z]) => local(x, z)) }));
  // A piece on the border has its other half in the next cell, and both stay or go together.
  const shared = (s: Surface) => s.ring.some((v) => Math.abs(v) > HALF - 0.01);
  const surfaces = repaint(uncover(surfacesOf(id), ways.get(id)!, bridges), bedsOf(bodies, centre)).flatMap((s) =>
    shared(s) ? [s] : withoutCrumbs(s),
  );
  const water = sheetsOf(bodies, centre, surfaces);
  const crossed = [
    ...bridges.map((b) => b.deck),
    ...foot.flatMap((f) => (f.cell === id ? [f.deck] : [])),
    ...(id === SLIDES_CELL ? slideDecks() : []),
  ];
  const fenced = fences.get(id)!;
  // Joining a centreline can swing its final segment into a previously clear parking bay.
  const joined = ways.get(id)!.filter((w) => DRIVABLE.test(w.highway) && w.path.some((v) => Math.abs(v) === HALF));
  return {
    surfaces,
    crossings: offDecks(crossings.filter((c) => touches(id, c.x, c.z, NEAR + c.length / 2)).map(place), bridges),
    markings: markingsOffDecks(lines, bridges, uncovered),
    ways: ways.get(id)!,
    signals: signals.filter(inside).map(place),
    parking: clearOfLanes(offDecks(parking.filter(inside).map(place), bridges), joined),
    ...(crossed.length ? { decks: crossed } : {}),
    ...(water.length ? { water } : {}),
    ...(fenced.length ? { fences: fenced } : {}),
  };
}

function surfacesOf(id: CellId): Surface[] {
  const centre = cellCentre(id);
  const before = drawn.slice(0, drawn.indexOf(id)).filter((other) => isNeighbour(other, id));
  let own = cutTo(splitSurfaces(drawings.get(id)!.surfaces), decided(id, id, id));
  const taken: Surface[] = [];
  before.forEach((other, k) => {
    const from = cellCentre(other);
    const [dx, dz] = [from.x - centre.x, from.z - centre.z];
    const move = (r: Ring): Ring => r.map((v, i) => round(v + (i % 2 ? dz : dx)));
    let pieces = cutTo(splitSurfaces(drawings.get(other)!.surfaces), decided(other, id, other)).map((s) => ({
      ...s,
      ring: move(s.ring),
      holes: s.holes.map(move),
    }));
    for (const earlier of before.slice(0, k)) pieces = cutAway(pieces, decided(earlier, id, id));
    taken.push(...pieces);
    own = cutAway(own, decided(other, id, id));
  });
  // Centimetre rounding can leave a corner a hair short of the border, and a slit as long as the edge that ends there.
  const onBorder = (r: Ring): Ring => r.map((v) => (Math.abs(Math.abs(v) - HALF) < 0.015 ? Math.sign(v) * HALF : v));
  const all = node([...taken, ...own].map((s) => ({ ...s, ring: onBorder(s.ring), holes: s.holes.map(onBorder) })));
  return [
    ...all.slice(0, taken.length),
    ...continueAcross(all.slice(taken.length), all.slice(0, taken.length)),
  ].flatMap(withoutCrumbs);
}

/** Cuts every way at the borders. Both pieces end in the same point, the one of the cell listed first. */
function joinWays(): Map<CellId, StreetWay[]> {
  const cut = new Map(
    drawn.map((id) => [
      id,
      drawings.get(id)!.ways.flatMap((w) => clip(w.path, HALF).map((path) => ({ ...w, path: path.map(round) }))),
    ]),
  );
  /** The border an end lies on, as the cell beyond it. */
  const beyond = (id: CellId, x: number, z: number): CellId | undefined => {
    const c = cellCentre(id);
    const [dx, dz] = [Math.abs(x) === HALF ? Math.sign(x) : 0, Math.abs(z) === HALF ? Math.sign(z) : 0];
    if (!dx && !dz) return undefined;
    return drawn.find((other) => {
      const o = cellCentre(other);
      return o.x === c.x + dx * 2 * HALF && o.z === c.z + dz * 2 * HALF;
    });
  };
  for (const id of drawn)
    for (const way of cut.get(id)!)
      for (const i of [0, way.path.length - 2]) {
        const [x, z] = [way.path[i]!, way.path[i + 1]!];
        const other = beyond(id, x, z);
        if (!other || drawn.indexOf(other) > drawn.indexOf(id)) continue;
        const [c, o] = [cellCentre(id), cellCentre(other)];
        let best: { x: number; z: number; d: number } | null = null;
        for (const theirs of cut.get(other)!) {
          if (theirs.id !== way.id) continue;
          for (const k of [0, theirs.path.length - 2]) {
            const [px, pz] = [round(theirs.path[k]! + o.x - c.x), round(theirs.path[k + 1]! + o.z - c.z)];
            const d = Math.hypot(px - x, pz - z);
            if (Math.max(Math.abs(px), Math.abs(pz)) === HALF && d < SAME.way && (!best || d < best.d))
              best = { x: px, z: pz, d };
          }
        }
        if (!best) console.warn(`${id}: way ${way.id} ${way.name} does not go on in ${other} at ${x}, ${z}`);
        else [way.path[i], way.path[i + 1]] = [best.x, best.z];
      }
  return cut;
}

/** Things that stand at a point, once each, in map coordinates. */
function joinPlaces(): { crossings: Crossing[]; parking: Placed[]; signals: Placed[] } {
  const gather = <T extends Placed>(list: (d: Drawing) => T[], same: (a: T, b: T) => boolean): T[] => {
    const out: T[] = [];
    /** What neighbours may have drawn too. */
    const shared: { from: CellId; p: T }[] = [];
    for (const id of drawn) {
      const c = cellCentre(id);
      for (const p of list(drawings.get(id)!)) {
        const at = { ...p, x: round(p.x + c.x), z: round(p.z + c.z) };
        if (deciderAt(at.x, at.z) !== id) continue;
        if (Math.max(Math.abs(p.x), Math.abs(p.z)) > HALF - 2 * NEAR) {
          if (shared.some((s) => s.from !== id && same(s.p, at))) continue;
          shared.push({ from: id, p: at });
        }
        out.push(at);
      }
    }
    return out;
  };
  const close = (a: Placed, b: Placed) => Math.hypot(a.x - b.x, a.z - b.z) < SAME.place;
  return {
    crossings: gather(
      (d) => d.crossings,
      (a, b) => Math.hypot(a.x - b.x, a.z - b.z) < (a.width + 3) / 2 + 1,
    ),
    parking: gather((d) => d.parking, close),
    signals: gather((d) => d.signals, close),
  };
}

function pairs(path: Ring): [x: number, z: number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < path.length; i += 2) out.push([path[i]!, path[i + 1]!]);
  return out;
}

/** Points along a path, `step` metres apart at most, its vertices among them. */
function samples(path: Ring, step: number): [x: number, z: number][] {
  const points = pairs(path);
  return points.flatMap(([x, z], i): [number, number][] => {
    const next = points[i + 1];
    if (!next) return [[x, z]];
    const n = Math.max(1, Math.ceil(Math.hypot(next[0] - x, next[1] - z) / step));
    return Array.from({ length: n }, (_, k): [number, number] => [
      x + ((next[0] - x) * k) / n,
      z + ((next[1] - z) * k) / n,
    ]);
  });
}

/** Every line on the ground once, in map coordinates. A line that enters a cell from an earlier one is that one's. */
function joinMarkings(): Marking[] {
  const out: Marking[] = [];
  const shared: { from: CellId; kind: Marking["kind"]; ax: number; az: number; bx: number; bz: number }[] = [];
  for (const id of drawn) {
    const c = cellCentre(id);
    const added: typeof shared = [];
    for (const m of drawings.get(id)!.markings) {
      const path = m.path.map((v, i) => round(v + (i % 2 ? c.z : c.x)));
      const dots = samples(path, 0.5);
      if (!dots.some(([x, z]) => cellAt(x, z) === id)) continue;
      const tolerance = m.kind === "bay" ? SAME.bay : SAME.line;
      const near = shared.filter(
        (s) => s.kind === m.kind && dots.some(([x, z]) => distance(s, x, z) < tolerance + 0.5),
      );
      const covered = (x: number, z: number, dx: number, dz: number) =>
        near.some((s) => {
          const [ex, ez] = [s.bx - s.ax, s.bz - s.az];
          const straight = Math.abs(dx * ex + dz * ez) > 0.9 * Math.hypot(dx, dz) * Math.hypot(ex, ez);
          return straight && distance(s, x, z) < tolerance;
        });
      const runs = near.length ? uncovered(path, covered) : [path];
      for (const run of runs) {
        out.push({ ...m, path: run });
        const points = pairs(run);
        if (points.every(([x, z]) => Math.max(Math.abs(x - c.x), Math.abs(z - c.z)) < HALF - 2 * NEAR)) continue;
        points
          .slice(1)
          .forEach(([bx, bz], i) =>
            added.push({ from: id, kind: m.kind, ax: points[i]![0], az: points[i]![1], bx, bz }),
          );
      }
    }
    // Only other cells draw the same line again.
    shared.push(...added);
  }
  return out;
}

function distance(s: { ax: number; az: number; bx: number; bz: number }, x: number, z: number): number {
  const [dx, dz] = [s.bx - s.ax, s.bz - s.az];
  const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(s.ax + dx * t - x, s.az + dz * t - z);
}

/** The stretches of a path that are not covered, half a metre long at least. */
function uncovered(path: Ring, covered: (x: number, z: number, dx: number, dz: number) => boolean): Ring[] {
  const out: Ring[] = [];
  let run: Ring = [];
  const flush = () => {
    const points = pairs(run);
    const length = points
      .slice(1)
      .reduce((sum, [x, z], i) => sum + Math.hypot(x - points[i]![0], z - points[i]![1]), 0);
    if (length >= 0.5) out.push(run);
    run = [];
  };
  const points = pairs(path);
  for (let i = 0; i + 1 < points.length; i++) {
    const [[ax, az], [bx, bz]] = [points[i]!, points[i + 1]!];
    const [dx, dz] = [bx - ax, bz - az];
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.25));
    let open = false;
    for (let k = 0; k < n; k++) {
      const free = !covered(ax + (dx * (k + 0.5)) / n, az + (dz * (k + 0.5)) / n, dx, dz);
      if (free && !run.length) run.push(round(ax + (dx * k) / n), round(az + (dz * k) / n));
      if (!free && run.length) {
        run.push(round(ax + (dx * k) / n), round(az + (dz * k) / n));
        flush();
      }
      open = free;
    }
    if (open) run.push(bx, bz);
  }
  if (run.length) flush();
  return out;
}
