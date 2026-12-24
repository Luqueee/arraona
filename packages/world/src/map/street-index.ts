import type { Deck, StreetWay } from "@arraona/shared";

const DRIVABLE: ReadonlySet<string> = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "motorway_link",
  "trunk_link",
  "primary_link",
  "secondary_link",
  "tertiary_link",
]);

/** The streets of a cell, segment by segment, as plain data. */
export interface Streets {
  /** x0, z0, x1, z1 of each. */
  segments: Float32Array;
  /** The way that each segment belongs to. */
  owners: Uint16Array;
  names: string[];
  drivable: boolean[];
  /** Whether it runs over a bridge. */
  raised: boolean[];
}

export function packStreets(ways: readonly StreetWay[], decks: readonly Deck[] = []): Streets {
  const onDeck = new Set(decks.map(({ way }) => way));
  const segments: number[] = [];
  const owners: number[] = [];
  ways.forEach(({ path }, way) => {
    for (let i = 0; i + 3 < path.length; i += 2) {
      segments.push(path[i]!, path[i + 1]!, path[i + 2]!, path[i + 3]!);
      owners.push(way);
    }
  });
  return {
    segments: new Float32Array(segments),
    owners: new Uint16Array(owners),
    names: ways.map(({ name }) => name),
    drivable: ways.map(({ highway }) => DRIVABLE.has(highway)),
    raised: ways.map(({ id }) => onDeck.has(id)),
  };
}

interface Part {
  streets: Streets;
  x: number;
  z: number;
  bounds: [x0: number, x1: number, z0: number, z1: number];
}

/** Nearest-street lookup over every named or drivable segment: a linear scan of the cells within reach. */
export class StreetIndex {
  /** Result of the last nearest() call. */
  readonly hit = { name: "", x: 0, z: 0, heading: 0, distance: Infinity, raised: false };
  private readonly parts = new Map<string, Part>();

  constructor(ways: readonly StreetWay[] = []) {
    if (ways.length > 0) this.add("", packStreets(ways), 0, 0);
  }

  /** @param x where the middle of the cell lies, like `z`. */
  add(id: string, streets: Streets, x: number, z: number) {
    const bounds: Part["bounds"] = [Infinity, -Infinity, Infinity, -Infinity];
    const { segments } = streets;
    for (let i = 0; i < segments.length; i += 2) {
      bounds[0] = Math.min(bounds[0], segments[i]! + x);
      bounds[1] = Math.max(bounds[1], segments[i]! + x);
      bounds[2] = Math.min(bounds[2], segments[i + 1]! + z);
      bounds[3] = Math.max(bounds[3], segments[i + 1]! + z);
    }
    this.parts.set(id, { streets, x, z, bounds });
  }

  remove(id: string) {
    this.parts.delete(id);
  }

  /** Finds the closest way of the kind asked for; false when nothing lies within `reach` metres. */
  nearest(x: number, z: number, reach: number, kind: "named" | "drivable"): boolean {
    const { hit } = this;
    let best = reach * reach;
    let found = false;
    for (const { streets, x: ox, z: oz, bounds } of this.parts.values()) {
      if (x < bounds[0] - reach || x > bounds[1] + reach || z < bounds[2] - reach || z > bounds[3] + reach) continue;
      const { segments, owners, names, drivable } = streets;
      for (let i = 0; i < owners.length; i++) {
        const way = owners[i]!;
        if (kind === "named" ? names[way] === "" : !drivable[way]) continue;
        const x0 = segments[4 * i]! + ox;
        const z0 = segments[4 * i + 1]! + oz;
        const dx = segments[4 * i + 2]! + ox - x0;
        const dz = segments[4 * i + 3]! + oz - z0;
        const length2 = dx * dx + dz * dz;
        if (length2 === 0) continue;
        const t = Math.min(1, Math.max(0, ((x - x0) * dx + (z - z0) * dz) / length2));
        const ex = x0 + dx * t - x;
        const ez = z0 + dz * t - z;
        const d2 = ex * ex + ez * ez;
        if (d2 >= best) continue;
        best = d2;
        found = true;
        hit.name = names[way]!;
        hit.raised = streets.raised[way]!;
        hit.x = x + ex;
        hit.z = z + ez;
        hit.heading = Math.atan2(-dx, -dz);
      }
    }
    if (found) hit.distance = Math.sqrt(best);
    return found;
  }
}
