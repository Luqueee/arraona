import {
  cellCentre,
  type CellId,
  type Deck,
  type Marking,
  type Placed,
  type Ring,
  type Surface,
  type Terrain,
  TERRAIN_N,
  sampleTerrain,
} from "@arraona/shared";
import { CACHE, REACH } from "../../cell";
import type { Drawing } from "../seams";
import { DRIVABLE } from "../network";
import { intersect, offset, polygonsOf, type Region, regionOf, subtract, union, unionOf } from "../region";
import { node } from "../surfaces";

/** What tools/world/stages/geometry/decks.ts measures of a bridge, in map coordinates. */
export interface MeasuredDeck {
  way: number;
  cell: CellId;
  /** Start of the carriageway's centre line and its direction. */
  x: number;
  z: number;
  dx: number;
  dz: number;
  /** Length of the bridge in OpenStreetMap; the deck found in the end may be a little longer or shorter. */
  length: number;
  width: number;
  walks: [left: number, right: number];
  thickness: number;
  parapet: number;
  /** Rows of pillars, metres from the start. */
  piers: number[];
  /** y of the asphalt every metre, the first one `BEFORE` metres before the start. */
  heights: number[];
}
/** What tools/world/stages/geometry/decks.ts writes: bridges of streets, still to be fitted to the ground, and finished footbridges. */
export interface DecksFile {
  roads: MeasuredDeck[];
  foot: { cell: CellId; deck: Deck }[];
}
export const MEASURED = `${CACHE}/decks.json`;
export const BEFORE = 30;

/** The ground is brought to the height and the level cross-section of the deck over this distance before each end. */
const APPROACH = 15;
/** The road goes on this far under the deck, so that no slit opens between them. */
const LAP = 0.5;
/** The kerbs run up to those of the deck over this distance, from this much further in. */
const MOUTH = { length: 8, inset: 0.8 };
/** The ground beside the road keeps its height from here on, measured from the edge of the deck. */
const SHOULDER = 2.5;
/** The ground under a deck stays this far below its asphalt. */
const BELOW = 0.35;

export interface PlacedDeck {
  deck: Deck;
  /** Ground whose surfaces the deck replaces, in the cell's own coordinates. */
  footprint: Region;
  /** Where the road before each end widens or narrows to the carriageway of the deck. */
  mouths: Ring[];
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const cm = (v: number): number => Math.round(v * 100) / 100;

/** Finds where the ground takes over from the deck, shapes it to meet the deck there and to stay under it in between. */
export function placeDeck(m: MeasuredDeck, terrain: Terrain): PlacedDeck {
  const centre = cellCentre(m.cell);
  const [ox, oz] = [m.x - centre.x, m.z - centre.z];
  const heightAt = (s: number): number => {
    const k = Math.max(0, Math.min(m.heights.length - 1.001, s + BEFORE));
    const i = Math.floor(k);
    return m.heights[i]! + (m.heights[i + 1]! - m.heights[i]!) * (k - i);
  };
  /** `s` along the deck and `r` to the right of its centre line. */
  const at = (s: number, r: number): [x: number, z: number] => [ox + m.dx * s - m.dz * r, oz + m.dz * s + m.dx * r];
  const [left, right] = [-m.width / 2 - m.walks[0], m.width / 2 + m.walks[1]];

  // The banks beside a road on an embankment fall away before the road does; they are raised to it below.
  const carried = (s: number, banked: boolean): boolean => {
    const y = heightAt(s);
    // A curved approach can have both banking and a crown. Fit each half to the
    // surveyed centreline, allowing up to 8% crossfall but never a missing bank.
    const half = m.width / 2;
    const centreY = sampleTerrain(terrain, ...at(s, 0));
    if (Math.abs(centreY - y) > 0.2) return false;
    for (const sign of [-1, 1]) {
      const slope = banked ? (sampleTerrain(terrain, ...at(s, sign * half)) - centreY) / half : 0;
      if (Math.abs(slope) > 0.08) return false;
      for (let r = half; r > 0; r -= 0.5)
        if (Math.abs(sampleTerrain(terrain, ...at(s, sign * r)) - y - slope * r) > 0.2) return false;
    }
    return true;
  };
  const endFrom = (step: 1 | -1): number => {
    for (const banked of [false, true])
      for (let s = Math.round(m.length / 2); s > -BEFORE + APPROACH && s < m.length + BEFORE - APPROACH; s += step)
        if (carried(s, banked) && carried(s + step, banked) && carried(s + 2 * step, banked)) return s;
    throw new Error(`the ground never reaches the deck of way ${m.way}`);
  };
  const [start, end] = [endFrom(-1), endFrom(1)];

  for (let r = 0; r < TERRAIN_N; r++)
    for (let c = 0; c < TERRAIN_N; c++) {
      const [px, pz] = [c - REACH - ox, r - REACH - oz];
      const s = px * m.dx + pz * m.dz;
      const side = pz * m.dx - px * m.dz;
      if (s < start - APPROACH || s > end + APPROACH) continue;
      const beside = Math.max(left - side, side - right);
      if (beside > SHOULDER) continue;
      const i = r * TERRAIN_N + c;
      const past = Math.max(start - s, s - end);
      // One row of samples past the lap still carries it; from there on the ground drops away to its own height.
      if (past < -(LAP + 1)) terrain[i] = Math.min(terrain[i]!, heightAt(s) - BELOW);
      else {
        const along = past <= 0 ? 1 : smooth(1 - past / APPROACH);
        const across = beside <= 0.5 ? 1 : smooth(1 - (beside - 0.5) / (SHOULDER - 0.5));
        terrain[i] = terrain[i]! + (heightAt(s) - terrain[i]!) * along * across;
      }
    }

  const path: number[] = [];
  const n = Math.ceil((end - start) / 4);
  for (let k = 0; k <= n; k++) {
    const s = start + ((end - start) * k) / n;
    const [x, z] = at(s, 0);
    path.push(cm(x), Math.round(heightAt(s) * 1000) / 1000, cm(z));
  }
  const across = right - left - 1;
  const middle = (left + right) / 2;
  const deck: Deck = {
    way: m.way,
    path,
    width: m.width,
    walks: m.walks,
    thickness: m.thickness,
    parapet: m.parapet,
    piers: m.piers.map((s) => {
      const [x, z] = at(s, middle);
      return { x: cm(x), z: cm(z), along: 1.2, across: cm(across) };
    }),
  };
  const [a, b] = [start + LAP, end - LAP];
  const ring: Ring = [...at(a, left - 0.3), ...at(a, right + 0.3), ...at(b, right + 0.3), ...at(b, left - 0.3)];
  const half = m.width / 2;
  const mouth = (inner: number, outer: number): Ring => [
    ...at(inner, -half),
    ...at(inner, half),
    ...at(outer, half - MOUTH.inset),
    ...at(outer, MOUTH.inset - half),
  ];
  return { deck, footprint: regionOf([ring]), mouths: [mouth(a, start - MOUTH.length), mouth(b, end + MOUTH.length)] };
}

/** Outline of the carriageway on a deck. */
export function carriagewayOf({ path, width }: Deck): Ring {
  const n = path.length;
  const [ax, az, bx, bz] = [path[0]!, path[2]!, path[n - 3]!, path[n - 1]!];
  const length = Math.hypot(bx - ax, bz - az);
  const [nx, nz] = [(-(bz - az) / length) * (width / 2), ((bx - ax) / length) * (width / 2)];
  return [ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz];
}

/** Takes the road off the ground under the decks and draws what passes there: other streets, and bare soil. */
export function uncover(surfaces: Surface[], ways: Drawing["ways"], decks: PlacedDeck[]): Surface[] {
  if (!decks.length) return surfaces;
  const all = decks.reduce<Region>((sum, d) => union(sum, d.footprint), []);
  const carried = new Set(decks.map((d) => d.deck.way));
  const strips = ways
    .filter((w) => DRIVABLE.test(w.highway) && !carried.has(w.id))
    .flatMap((w) => {
      const out: { ring: Ring; holes: Ring[] }[] = [];
      for (let i = 0; i + 3 < w.path.length; i += 2) {
        const [ax, az, bx, bz] = w.path.slice(i, i + 4) as [number, number, number, number];
        const l = Math.hypot(bx - ax, bz - az) || 1;
        const [tx, tz] = [(bx - ax) / l, (bz - az) / l];
        const h = w.width / 2;
        const ring: Ring = [
          ax - tx - tz * h,
          az - tz + tx * h,
          bx + tx - tz * h,
          bz + tz + tx * h,
          bx + tx + tz * h,
          bz + tz - tx * h,
          ax - tx + tz * h,
          az - tz - tx * h,
        ];
        out.push({ ring, holes: [] });
      }
      return out;
    });
  const road = strips.length ? intersect(unionOf(strips), all) : [];
  const mouths = subtract(unionOf(decks.flatMap((d) => d.mouths.map((ring) => ({ ring, holes: [] })))), all);
  const near = offset(union(all, mouths), 1);
  let before: Region = mouths;
  const kept = surfaces.flatMap((s): Surface[] => {
    const region = regionOf([s.ring, ...s.holes]);
    if (!intersect(region, near).length) return [s];
    const left = subtract(region, all);
    if (s.kind !== "road") return polygonsOf(subtract(left, mouths)).map((p) => ({ ...s, ...p }));
    before = union(before, left);
    return [];
  });
  const under: Surface[] = [
    ...polygonsOf(before).map((p): Surface => ({ kind: "road", material: "asphalt", ...p })),
    ...polygonsOf(road).map((p): Surface => ({ kind: "road", material: "asphalt", ...p })),
    ...polygonsOf(subtract(all, road)).map((p): Surface => ({ kind: "green", material: "soil", ...p })),
  ];
  return node([...kept, ...under]);
}

/** Whether a point lies on the ground that a deck has taken over. */
export function underDeck(decks: PlacedDeck[], x: number, z: number): boolean {
  return decks.some(({ deck }) => {
    const [ax, az] = [deck.path[0]!, deck.path[2]!];
    const [bx, bz] = [deck.path.at(-3)!, deck.path.at(-1)!];
    const length = Math.hypot(bx - ax, bz - az);
    const s = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / length;
    const r = ((z - az) * (bx - ax) - (x - ax) * (bz - az)) / length;
    return s > 0 && s < length && r > -deck.width / 2 - deck.walks[0] - 0.3 && r < deck.width / 2 + deck.walks[1] + 0.3;
  });
}

export const offDecks = <T extends Placed>(list: T[], decks: PlacedDeck[]): T[] =>
  list.filter((p) => !underDeck(decks, p.x, p.z));

/** Lines on the road stop where a deck begins. */
export function markingsOffDecks(
  markings: Marking[],
  decks: PlacedDeck[],
  cut: (path: Ring, covered: (x: number, z: number) => boolean) => Ring[],
): Marking[] {
  if (!decks.length) return markings;
  return markings.flatMap((m) => cut(m.path, (x, z) => underDeck(decks, x, z)).map((path) => ({ ...m, path })));
}
