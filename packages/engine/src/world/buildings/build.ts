import { ShapeUtils, Vector2 } from "three";
import {
  CHUNKS,
  KERB,
  chunkIndex,
  sampleTerrain,
  type BuildingPart,
  type Ring,
  type StreetsFile,
  type Terrain,
} from "@arraona/shared";
import type { Chunked } from "../chunked";
import { addDeck } from "../decks";
import { addFence } from "../fences";
import { eixWall } from "./landmarks/eix";
import { eixSite, monument } from "./landmarks/sites";
import { addPortico, monumentWall } from "./landmarks/monuments";
import { addMarketDome } from "./landmarks/market-roof";
import { addStadium } from "./landmarks/stadium";
import { addWaterTower } from "./landmarks/water-tower";
import { passagePlan } from "@arraona/world";
import { randomFrom, styleFor } from "./style";
import { WallBuilder, type Building, type Sink, type Wall } from "./walls";
import {
  ATTACHED,
  FACE,
  FacadeWriter,
  LAYER,
  RAIL,
  RailWriter,
  STANDING,
  SolidWriter,
  makeFrame,
  pack,
  type Frame,
} from "./writers";

interface Edge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  k: "street" | "court" | "party";
  lo: number;
  /** Footprint corners the edge runs past, as x, z pairs. */
  passed?: number[];
}

/** A straight wall may leave the footprint by this much before a slit opens beside it. */
const OFF_LINE = 0.008;

/** Roof surface over a part, as one or two planes. */
interface RoofShape {
  height(x: number, z: number): number;
  /** Signed distance to the ridge line, or null when a single plane covers the part. */
  ridge: ((x: number, z: number) => number) | null;
}

function ringArea(r: Ring) {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j]! * r[i + 1]! - r[i]! * r[j + 1]!;
  return Math.abs(a / 2);
}

/** Ring edges with nearly straight runs of the same kind joined, so one facade is dressed as one wall. */
function edgesOf(part: BuildingPart): Edge[] {
  const { ring, edges } = part;
  const n = edges.length;
  const out: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const edge = edges[i]!;
    const next: Edge = {
      ax: ring[i * 2]!,
      az: ring[i * 2 + 1]!,
      bx: ring[j * 2]!,
      bz: ring[j * 2 + 1]!,
      k: edge.k,
      lo: edge.lo,
    };
    const last = out[out.length - 1];
    if (last && joins(last, next)) {
      (last.passed ??= []).push(last.bx, last.bz);
      last.bx = next.bx;
      last.bz = next.bz;
      last.lo = Math.min(last.lo, next.lo);
    } else out.push(next);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (first && last && out.length > 3 && joins(last, first)) {
    first.ax = last.ax;
    first.az = last.az;
    first.lo = Math.min(first.lo, last.lo);
    out.pop();
  }
  return out;
}

function joins(a: Edge, b: Edge) {
  if (a.k !== b.k || Math.abs(a.lo - b.lo) > 0.35) return false;
  const length = Math.hypot(b.bx - a.ax, b.bz - a.az);
  const strays = (x: number, z: number) =>
    Math.abs((x - a.ax) * (b.bz - a.az) - (z - a.az) * (b.bx - a.ax)) > OFF_LINE * length;
  if (strays(a.bx, a.bz)) return false;
  if (a.passed) for (let i = 0; i < a.passed.length; i += 2) if (strays(a.passed[i]!, a.passed[i + 1]!)) return false;
  if (b.passed) for (let i = 0; i < b.passed.length; i += 2) if (strays(b.passed[i]!, b.passed[i + 1]!)) return false;
  const ux = a.bx - a.ax;
  const uz = a.bz - a.az;
  const vx = b.bx - b.ax;
  const vz = b.bz - b.az;
  const lengths = Math.hypot(ux, uz) * Math.hypot(vx, vz);
  return ux * vx + uz * vz > 0 && Math.abs(ux * vz - uz * vx) < 0.03 * lengths;
}

function roofShape(part: BuildingPart, deck: number): RoofShape {
  const { roof, ring, y1 } = part;
  const rise = roof.ridgeY - y1;
  if (roof.kind === "flat" || rise < 0.15) return { height: () => deck, ridge: null };
  const hx = -Math.sin(roof.axis);
  const hz = -Math.cos(roof.axis);
  // Gable: distance is measured across the ridge. Shed: along the fall.
  const dx = roof.kind === "gable" ? -hz : hx;
  const dz = roof.kind === "gable" ? hx : hz;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const s = ring[i]! * dx + ring[i + 1]! * dz;
    min = Math.min(min, s);
    max = Math.max(max, s);
  }
  const span = Math.max(0.5, max - min);
  if (roof.kind === "shed") return { height: (x, z) => y1 + rise * (1 - (x * dx + z * dz - min) / span), ridge: null };
  const mid = (min + max) / 2;
  return {
    height: (x, z) => y1 + rise * (1 - Math.abs(x * dx + z * dz - mid) / (span / 2)),
    ridge: (x, z) => x * dx + z * dz - mid,
  };
}

/** Wall top outline: level for flat roofs, broken under the ridge for pitched ones. */
function profileOf(f: Frame, shape: RoofShape, level: number | null): number[] {
  if (level !== null) return [0, level, f.length, level];
  const bx = f.x + f.tx * f.length;
  const bz = f.z + f.tz * f.length;
  const profile = [0, shape.height(f.x, f.z)];
  if (shape.ridge) {
    const a = shape.ridge(f.x, f.z);
    const b = shape.ridge(bx, bz);
    if (a * b < 0) {
      const u = (f.length * a) / (a - b);
      profile.push(u, shape.height(f.x + f.tx * u, f.z + f.tz * u));
    }
  }
  profile.push(f.length, shape.height(bx, bz));
  return profile;
}

const mixColor = (a: number, b: number, t: number) => {
  const channel = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t) << shift;
  return channel(16) | channel(8) | channel(0);
};

function roofSurface(part: BuildingPart, pitched: boolean, factory: boolean): number {
  const color = Number.parseInt(part.roof.color.slice(1), 16);
  const red = (color >> 16) & 255;
  const blue = color & 255;
  const reddish = red > blue * 1.22;
  if (pitched)
    return factory && !reddish ? pack(color, LAYER.metal) : pack(mixColor(color, 0xa35e3a, 0.55), LAYER.tile);
  return reddish ? pack(mixColor(color, 0x9a5b42, 0.35), LAYER.paving) : pack(color, LAYER.concrete);
}

function addRoof(out: SolidWriter, part: BuildingPart, shape: RoofShape, color: number, main: Frame) {
  const outline: Vector2[] = [];
  for (let i = 0; i < part.ring.length; i += 2) outline.push(new Vector2(part.ring[i]!, part.ring[i + 1]!));
  const holes = part.holes.map((h) => {
    const points: Vector2[] = [];
    for (let i = 0; i < h.length; i += 2) points.push(new Vector2(h[i]!, h[i + 1]!));
    return points;
  });
  const points = [outline, ...holes].flat();
  const pitched = part.roof.kind !== "flat" && part.roof.ridgeY - part.y1 >= 0.15;
  const { axis, kind } = part.roof;
  // Unit vector pointing down the slope on the positive side.
  const sx = kind === "gable" ? Math.cos(axis) : -Math.sin(axis);
  const sz = kind === "gable" ? -Math.sin(axis) : -Math.cos(axis);

  const plane = (poly: number[], side: number) => {
    const ax = poly[0]!;
    const az = poly[1]!;
    const y = shape.height(ax, az);
    let gradient = 0;
    let dx = main.tx;
    let dz = main.tz;
    if (pitched) {
      dx = sx * side;
      dz = sz * side;
      // Slope measured inside this plane, one centimetre downhill.
      const cx = (poly[0]! + poly[2]! + poly[4]!) / 3;
      const cz = (poly[1]! + poly[3]! + poly[5]!) / 3;
      gradient = (shape.height(cx, cz) - shape.height(cx + dx * 0.01, cz + dz * 0.01)) / 0.01;
      if (gradient < 0) {
        gradient = -gradient;
        dx = -dx;
        dz = -dz;
      }
    }
    const l = Math.hypot(gradient, 1);
    const stretch = l;
    for (let i = 2; i + 3 < poly.length; i += 2) {
      const bx = poly[i]!;
      const bz = poly[i + 1]!;
      const cx = poly[i + 2]!;
      const cz = poly[i + 3]!;
      const facing = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      if (Math.abs(facing) < 1e-5) continue;
      const p = [ax, y, az];
      const uv = [ax * -dz + az * dx, -(ax * dx + az * dz) * stretch];
      const second = facing > 0 ? [bx, bz, cx, cz] : [cx, cz, bx, bz];
      for (let k = 0; k < 4; k += 2) {
        const x = second[k]!;
        const z = second[k + 1]!;
        p.push(x, shape.height(x, z), z);
        uv.push(x * -dz + z * dx, -(x * dx + z * dz) * stretch);
      }
      out.triangle(p, (dx * gradient) / l, 1 / l, (dz * gradient) / l, uv, color);
    }
  };

  for (const [ia, ib, ic] of ShapeUtils.triangulateShape(outline, holes) as [number, number, number][]) {
    const triangle = [points[ia]!, points[ib]!, points[ic]!];
    if (!shape.ridge) {
      plane([triangle[0]!.x, triangle[0]!.y, triangle[1]!.x, triangle[1]!.y, triangle[2]!.x, triangle[2]!.y], 1);
      continue;
    }
    for (const side of [1, -1]) {
      const clipped: number[] = [];
      for (let i = 0; i < 3; i++) {
        const a = triangle[i]!;
        const b = triangle[(i + 1) % 3]!;
        const da = shape.ridge(a.x, a.y) * side;
        const db = shape.ridge(b.x, b.y) * side;
        if (da >= 0) clipped.push(a.x, a.y);
        if (da * db < 0) {
          const t = da / (da - db);
          clipped.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        }
      }
      if (clipped.length >= 6) plane(clipped, side);
    }
  }
}

/** Overhang of tiles beyond a wall whose top is level. */
function addEaves(out: SolidWriter, f: Frame, y: number, slope: number, color: number, depth: number, soffit: number) {
  const L = f.length;
  const low = y - slope * depth;
  out.quad(
    f,
    [0, low, depth, L, low, depth, L, y + 0.03, 0, 0, y + 0.03, 0],
    [0, -depth, L, -depth, L, 0, 0, 0],
    color,
  );
  out.quad(
    f,
    [0, low - 0.1, depth, L, low - 0.1, depth, L, low, depth, 0, low, depth],
    [0, 0, L, 0, L, 0.1, 0, 0.1],
    color,
  );
  out.quad(
    f,
    [0, y - 0.09, 0, L, y - 0.09, 0, L, low - 0.1, depth, 0, low - 0.1, depth],
    [0, 0, L, 0, L, depth, 0, depth],
    soffit,
  );
}

function insideRing(ring: Ring, x: number, z: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!;
    const zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi) + ring[i]!) inside = !inside;
  }
  return inside;
}

function ringDistance(ring: Ring, x: number, z: number) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const dx = ring[i]! - ring[j]!;
    const dz = ring[i + 1]! - ring[j + 1]!;
    const t = Math.min(1, Math.max(0, ((x - ring[j]!) * dx + (z - ring[j + 1]!) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ring[j]! + dx * t - x, ring[j + 1]! + dz * t - z));
  }
  return best;
}

/** Random point at least `clearance` from every edge, or null. */
function spotOn(part: BuildingPart, clearance: number, random: () => number): [number, number] | null {
  const { ring, holes } = part;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    minX = Math.min(minX, ring[i]!);
    maxX = Math.max(maxX, ring[i]!);
    minZ = Math.min(minZ, ring[i + 1]!);
    maxZ = Math.max(maxZ, ring[i + 1]!);
  }
  for (let k = 0; k < 10; k++) {
    const x = minX + (maxX - minX) * random();
    const z = minZ + (maxZ - minZ) * random();
    if (!insideRing(ring, x, z) || ringDistance(ring, x, z) < clearance) continue;
    if (holes.some((h) => insideRing(h, x, z) || ringDistance(h, x, z) < clearance)) continue;
    return [x, z];
  }
  return null;
}

const AERIAL = pack(0x9b9d9e, 0);
const DOOR = pack(0x6d6f6c, LAYER.plain);
const CHIMNEY_CAP = pack(0x9a5f43, LAYER.plain);

function addRoofClutter(
  sink: Sink,
  part: BuildingPart,
  building: Building,
  shape: RoofShape,
  deck: number,
  area: number,
  main: Frame,
  random: () => number,
) {
  const { style } = building;
  if (deck - building.base < 5 || style.kind === "church" || style.kind === "tower") return;
  const { solid, rail } = sink;
  const flat = !shape.ridge && part.roof.kind === "flat";
  const at = (x: number, z: number): Frame => ({ ...main, x, z, length: 1 });

  if (flat && area > 75 && part.floors >= 3 && style.kind !== "factory") {
    const spot = spotOn(part, 2.1, random);
    if (spot) {
      const f = at(spot[0], spot[1]);
      const w = 1.3 + random() * 0.4;
      const d = 1.4 + random() * 0.6;
      solid.box(f, -w, w, deck, deck + 2.45, -d, d, style.court, STANDING);
      solid.box(
        f,
        -w - 0.15,
        w + 0.15,
        deck + 2.45,
        deck + 2.6,
        -d - 0.15,
        d + 0.15,
        style.stone,
        ATTACHED | FACE.back,
      );
      solid.box(f, -0.42, 0.42, deck + 0.05, deck + 2.05, d, d + 0.02, DOOR, FACE.front);
    }
  }
  const chimneys = area > 45 ? 1 + Math.floor(random() * 2.1) : random() < 0.25 ? 1 : 0;
  for (let i = 0; i < chimneys; i++) {
    const spot = spotOn(part, 0.45, random);
    if (!spot) continue;
    const f = at(spot[0], spot[1]);
    const y = shape.height(spot[0], spot[1]);
    const top = y + 1 + random() * 0.9;
    const w = 0.24 + random() * 0.18;
    solid.box(
      f,
      -w,
      w,
      y - 0.4,
      top,
      -0.24,
      0.24,
      random() < 0.5 ? style.court : pack(0xa8674a, LAYER.brick),
      STANDING,
    );
    solid.box(f, -w - 0.06, w + 0.06, top, top + 0.07, -0.3, 0.3, CHIMNEY_CAP, ATTACHED | FACE.back);
  }
  if (area > 35 && random() < 0.75) {
    const spot = spotOn(part, 0.8, random);
    if (spot) {
      const turn = random() * Math.PI;
      const f: Frame = {
        x: spot[0],
        z: spot[1],
        tx: Math.cos(turn),
        tz: Math.sin(turn),
        nx: -Math.sin(turn),
        nz: Math.cos(turn),
        length: 1,
      };
      const y = shape.height(spot[0], spot[1]);
      const h = 2.6 + random() * 1.4;
      rail.panel(f, -0.62, 0, 0.62, 0, y, h, RAIL.aerial, AERIAL);
      rail.panel(f, 0, -0.62, 0, 0.62, y, h - 0.02, RAIL.aerial, AERIAL);
    }
  }
  if (flat && area > 60 && style.kind !== "factory") {
    for (let i = random() < 0.5 ? 2 : 0; i > 0; i--) {
      const spot = spotOn(part, 0.8, random);
      if (spot)
        solid.box(
          at(spot[0], spot[1]),
          -0.45,
          0.45,
          deck + 0.12,
          deck + 0.85,
          -0.18,
          0.18,
          pack(0xd0cfc8, LAYER.plain),
          STANDING,
        );
    }
  }
}

export const emptySink = (): Sink => ({
  facade: new FacadeWriter(),
  solid: new SolidWriter(),
  rail: new RailWriter(),
  detail: new SolidWriter(),
});

export function* describeBuildings(parts: BuildingPart[], terrain: Terrain): Generator<null, Map<string, Building>> {
  const groups = new Map<string, BuildingPart[]>();
  for (const part of parts) {
    const group = groups.get(part.ref);
    if (group) group.push(part);
    else groups.set(part.ref, [part]);
  }
  yield null;
  const buildings = new Map<string, Building>();
  for (const [ref, parts] of groups) {
    if (buildings.size % 128 === 127) yield null;
    let floors = 1;
    let top = -Infinity;
    let main = parts[0]!;
    let mainVolume = 0;
    let groundSum = 0;
    let streetLength = 0;
    for (const part of parts) {
      const area = ringArea(part.ring);
      const volume = area * (part.y1 - part.y0);
      if (volume > mainVolume) {
        mainVolume = volume;
        main = part;
      }
      if (area > 14) {
        floors = Math.max(floors, part.floors);
        top = Math.max(top, part.y1);
      }
      part.edges.forEach((edge, i) => {
        if (edge.k !== "street") return;
        const j = ((i + 1) % part.edges.length) * 2;
        const ax = part.ring[i * 2]!;
        const az = part.ring[i * 2 + 1]!;
        const length = Math.hypot(part.ring[j]! - ax, part.ring[j + 1]! - az);
        groundSum += length * sampleTerrain(terrain, (ax + part.ring[j]!) / 2, (az + part.ring[j + 1]!) / 2);
        streetLength += length;
      });
    }
    if (top === -Infinity) top = main.y1;
    const style = styleFor(main, floors);
    const base = streetLength > 0 ? groundSum / streetLength : main.y0;
    let groundHeight = style.groundHeight;
    let floorHeight = 3.2;
    const height = top - base - 0.1;
    if (floors > 1) {
      floorHeight = (height - groundHeight) / (floors - 1);
      if (floorHeight < 2.75) {
        groundHeight = 3.3;
        floorHeight = (height - groundHeight) / (floors - 1);
      }
      if (floorHeight < 2.6 || floorHeight > 4.3) {
        const count = Math.max(1, Math.round((height - groundHeight) / 3.2));
        floorHeight = Math.min(4.3, Math.max(2.6, (height - groundHeight) / count));
      }
    }
    buildings.set(ref, { style, base, groundHeight, floorHeight });
  }
  return buildings;
}

/** Overlap between walls that meet, so rounding never shows a pixel between them. */
const SEAM = 0.002;

export function addPart(sink: Sink, part: BuildingPart, building: Building, terrain: Terrain, index: number) {
  const { style } = building;
  const random = randomFrom(part.id);
  const area = ringArea(part.ring);
  const site = eixSite(part);
  const landmark = monument(part);
  const flat = part.roof.kind === "flat" || part.roof.ridgeY - part.y1 < 0.15;
  // The measured top of a flat roof is its parapet: the terrace lies behind and below it.
  const parapet =
    !site && !landmark && flat && area > 12 && part.y1 - part.y0 > 2.9
      ? Math.min(style.parapet, part.y1 - part.y0 - 2.6)
      : 0;
  const deck = part.y1 - parapet;
  const shape = roofShape(part, deck);
  const plan = part.passages?.length ? passagePlan(part) : null;
  const edges: Edge[] = plan?.edges ?? edgesOf(part);
  const holeEdges: Edge[] = plan?.holes ?? [];
  if (!plan)
    for (const h of part.holes) {
      for (let i = 0; i < h.length; i += 2) {
        const j = (i + 2) % h.length;
        holeEdges.push({ ax: h[i]!, az: h[i + 1]!, bx: h[j]!, bz: h[j + 1]!, k: "court", lo: part.y0 });
      }
    }

  let main = makeFrame(0, 0, 1, 0);
  let longest = 0;
  const walls = new WallBuilder(sink, building, part, random);
  const surface = roofSurface(part, !flat, style.kind === "factory");
  const slope = flat ? 0 : 0.3;
  const all = [...edges, ...holeEdges];
  const railed = edges.map((edge) => {
    if (parapet <= 0.6 || edge.k === "party" || Math.hypot(edge.bx - edge.ax, edge.bz - edge.az) < 1) return false;
    const ground = Math.max(sampleTerrain(terrain, edge.ax, edge.az), sampleTerrain(terrain, edge.bx, edge.bz));
    const deep = deck - Math.max(edge.lo, ground);
    // Terraces over lower floors get a railing, upper ones a plain parapet.
    if (edge.k === "court") return deep < 7 && style.seed % 2 === 0;
    const balustrade = style.kind === "modernist" || style.kind === "townhall" || style.kind === "tower";
    return balustrade && deep > 5;
  });
  all.forEach((edge, i) => {
    const frame = makeFrame(edge.ax, edge.az, edge.bx, edge.bz);
    if (frame.length < 0.005) return;
    frame.x -= frame.tx * SEAM;
    frame.z -= frame.tz * SEAM;
    frame.length += 2 * SEAM;
    if (frame.length > longest) {
      longest = frame.length;
      main = frame;
    }
    const profile = profileOf(frame, shape, flat ? part.y1 : null);
    const a = sampleTerrain(terrain, edge.ax, edge.az);
    const b = sampleTerrain(terrain, edge.bx, edge.bz);
    const groundMin = lowestGround(terrain, edge, Math.min(a, b));
    const wall: Wall = {
      frame,
      // Walls with nothing in front reach the ground as drawn, which can lie below the surveyed foot.
      lo: edge.lo <= part.y0 ? Math.min(edge.lo, groundMin - 1) : edge.lo,
      ground: Math.max(a, b) + (edge.k === "street" ? KERB : 0),
      groundMin,
      eaves: deck,
      profile,
      seed: style.seed + index * 17 + i * 131,
      cornerStart: false,
      cornerEnd: false,
    };
    if (site && (flat || site === "sabadell" || site === "bank") && edge.k !== "party") {
      eixWall(site, sink, wall, part.y1);
      if (!flat)
        for (let j = 2; j < profile.length; j += 2) {
          const a = profile[j - 2]!,
            b = profile[j]!;
          if (Math.max(profile[j - 1]!, profile[j + 1]!) > part.y1)
            sink.solid.quad(
              frame,
              [a, part.y1, 0, b, part.y1, 0, b, profile[j + 1]!, 0, a, profile[j - 1]!, 0],
              [a, 0, b, 0, b, 1, a, 1],
              style.court,
            );
        }
      return;
    }
    if (landmark && !plan && edge.k !== "party" && monumentWall(landmark, sink, wall, part.y1)) return;
    // Holes always keep their parapet: another part may stand in them.
    const open = railed[i] ?? false;
    let faces: number = FACE.back | FACE.top;
    if (i < edges.length) {
      // Where the next side has a railing instead, the end of the parapet shows.
      if (railed[(i + edges.length - 1) % edges.length]) faces |= FACE.left;
      if (railed[(i + 1) % edges.length]) faces |= FACE.right;
    }
    if (edge.k === "party") {
      walls.party(wall);
      if (parapet > 0) sink.solid.box(frame, 0, frame.length, deck, part.y1, -0.12, -0.002, style.court, faces);
      return;
    }
    const level = Math.max(profile[1]!, profile[profile.length - 1]!) - part.y1 < 0.2 && profile.length === 4;
    if (edge.k === "street") {
      if (i < edges.length) {
        wall.cornerStart = turnsOut(edges[(i + edges.length - 1) % edges.length]!, edge);
        wall.cornerEnd = turnsOut(edge, edges[(i + 1) % edges.length]!);
      }
      if (open) wall.profile[1] = wall.profile[3] = deck;
      walls.street(wall);
      if (open) {
        sink.rail.panel(
          frame,
          0,
          -0.1,
          frame.length,
          -0.1,
          deck,
          parapet,
          RAIL.balusters,
          (style.stone & 0xffffff) >>> 0,
        );
        sink.solid.box(frame, 0, frame.length, part.y1 - 0.1, part.y1, -0.22, 0.03, style.stone, ATTACHED | FACE.back);
        const posts = Math.max(1, Math.round(frame.length / 2.6));
        for (let k = 0; k <= posts; k++) {
          const u = Math.min(frame.length - 0.16, Math.max(0.16, (frame.length * k) / posts));
          sink.solid.box(frame, u - 0.16, u + 0.16, deck, part.y1, -0.24, 0.05, style.stone, ATTACHED | FACE.back);
        }
      } else if (!flat && level && frame.length > 1)
        addEaves(sink.solid, frame, part.y1, slope, surface, 0.4, style.stone);
    } else {
      if (open) wall.profile[1] = wall.profile[3] = deck;
      walls.court(wall);
      if (open) sink.rail.panel(frame, 0, -0.08, frame.length, -0.08, deck, parapet, RAIL.bars, style.iron);
      if (!flat && level && frame.length > 1) addEaves(sink.solid, frame, part.y1, slope, surface, 0.25, style.stone);
    }
    if (parapet > 0 && !open) sink.solid.box(frame, 0, frame.length, deck, part.y1, -0.18, -0.002, style.court, faces);
  });
  if (plan) {
    const concrete = pack(0xa6a098, LAYER.concrete);
    for (const { ax, az, bx, bz, top } of plan.liners) {
      const frame = makeFrame(ax, az, bx, bz);
      const bottom = Math.min(part.y0, sampleTerrain(terrain, ax, az), sampleTerrain(terrain, bx, bz)) - 1;
      sink.solid.box(frame, 0, frame.length, bottom, top, -0.1, 0, concrete, FACE.front);
    }
    for (const face of plan.ceilings) {
      const uv = [face[0]!, face[2]!, face[3]!, face[5]!, face[6]!, face[8]!];
      sink.solid.triangle(face, 0, -1, 0, uv, concrete);
    }
  }
  addRoof(sink.solid, part, shape, surface, main);
  if (part.id === "5501001DG2050B.3") addMarketDome(sink.solid, part);
  if (part.id === "4410001DG2041A.4") addStadium(sink.solid, part, terrain);
  if (!site && !landmark && area > 18) addRoofClutter(sink, part, building, shape, deck, area, main, random);
}

/** Lowest terrain along a wall: a long one can span a dip that neither end shows. */
function lowestGround(terrain: Terrain, edge: Edge, ends: number) {
  const steps = Math.ceil(Math.hypot(edge.bx - edge.ax, edge.bz - edge.az) / 1.5);
  let y = ends;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    y = Math.min(y, sampleTerrain(terrain, edge.ax + (edge.bx - edge.ax) * t, edge.az + (edge.bz - edge.az) * t));
  }
  return y;
}

function turnsOut(a: Edge, b: Edge) {
  if (a.k !== "street" || b.k !== "street") return false;
  return (a.bx - a.ax) * (b.bz - b.az) - (a.bz - a.az) * (b.bx - b.ax) < 0;
}

/** How far balconies and cornices stand out from the walls, metres. */
const RELIEF = 1.5;

/**
 * The buildings of a cell, its fences and what is not road of its bridges: one set of buffers per material, in pieces of
 * one chunk each.
 */
export function* buildBuildings(
  parts: BuildingPart[],
  terrain: Terrain,
  { decks = [], fences = [] }: Pick<StreetsFile, "decks" | "fences"> = {},
): Generator<null, Record<keyof Sink, Chunked | null>> {
  const buildings = yield* describeBuildings(parts, terrain);
  yield null;
  const chunks: number[][] = Array.from({ length: CHUNKS * CHUNKS }, () => []);
  parts.forEach((part, i) => {
    let x = 0;
    let z = 0;
    for (let k = 0; k < part.ring.length; k += 2) {
      x += part.ring[k]!;
      z += part.ring[k + 1]!;
    }
    const n = part.ring.length / 2;
    chunks[chunkIndex(x / n, z / n)]!.push(i);
  });
  yield null;

  const sink = emptySink();
  const kinds = ["facade", "solid", "rail", "detail"] as const;
  const ranges = { facade: [] as number[], solid: [] as number[], rail: [] as number[], detail: [] as number[] };
  const boxes = { facade: [] as number[], solid: [] as number[], rail: [] as number[], detail: [] as number[] };
  for (const [c, members] of chunks.entries()) {
    const lines = fences.filter(({ path }) => {
      const middle = Math.floor(path.length / 4) * 2;
      return chunkIndex(path[middle]!, path[middle + 1]!) === c;
    });
    const bridges = decks.filter(({ path }) => {
      const middle = Math.floor(path.length / 6) * 3;
      return chunkIndex(path[middle]!, path[middle + 2]!) === c;
    });
    if (members.length + bridges.length + lines.length === 0) continue;
    const vertices = kinds.map((kind) => sink[kind].vertices);
    const indices = kinds.map((kind) => sink[kind].indexCount);
    let count = 0;
    for (const i of members) {
      const part = parts[i]!;
      addPart(sink, part, buildings.get(part.ref)!, terrain, i);
      if (part.ref === "6012402DG2061B") addWaterTower(sink, part.y0);
      if (part.id === "5800701DG2050B.3") addPortico(sink, part.y1);
      if (++count % 32 === 0) yield null;
    }
    const ground = (x: number, z: number) => sampleTerrain(terrain, x, z);
    for (const deck of bridges) addDeck(sink, deck, ground);
    for (const fence of lines) addFence(sink, fence, ground);
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    kinds.forEach((kind, k) => sink[kind].extend(box, vertices[k]!));
    for (let axis = 0; axis < 3; axis++) {
      box[axis]! -= RELIEF;
      box[axis + 3]! += RELIEF;
    }
    kinds.forEach((kind, k) => {
      const added = sink[kind].indexCount - indices[k]!;
      if (added === 0) return;
      ranges[kind].push(indices[k]!, added);
      boxes[kind].push(...box);
    });
  }
  const build = (kind: keyof Sink) => sink[kind].build(Uint32Array.from(ranges[kind]), Float32Array.from(boxes[kind]));
  return { facade: build("facade"), solid: build("solid"), rail: build("rail"), detail: build("detail") };
}
