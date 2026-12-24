import { directionAt, type Edge, type Graph, turnKey } from "./graph";
import type { Leg, Origin, Place } from "./route";

/** Something the driver has to do, or could doubt about. */
export interface Step {
  kind: "turn" | "slight" | "sharp" | "keep" | "straight" | "roundabout" | "uturn" | "arrive";
  /** Change of heading in radians, positive to the left. On arrival, the side of the destination: 1 left, -1 right. */
  angle: number;
  /** Where it begins, on the map. */
  x: number;
  z: number;
  /** Metres from the start of the route to where it begins, and to where it is over. */
  at: number;
  end: number;
  /** Street that it leads into, empty without a name. */
  street: string;
  /** Of a roundabout, 1 for the first; 0 otherwise. */
  exit: number;
  /** Roundabout: headings of all its exits against that of the entry, in driving order, ours last. */
  exits: number[];
}

/** Headings are measured over this much road before and after a junction, metres. */
const LOOK = 13;
/** Junctions closer than this are one for the driver: a road with two carriageways, a street that steps aside. */
const CLUSTER = 15;
/** Where the name of the street is only written further on, metres. */
const NAMED_WITHIN = 120;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
/** Less than this is no turn at all, and up to the second one follows the road unless another goes straighter. */
const STRAIGHT = rad(20);
const BEND = rad(42);
const SHARP = rad(128);
const BACK = rad(168);
/** Two ways out that are closer to each other than this can be mistaken. */
const ALIKE = rad(38);
/** How far round each turn looks on its sign: with several streets on one side, the sign has to point at ours. */
const DRAWN = { slight: rad(45), turn: rad(90), sharp: rad(135) } as const;
/** The door is ahead or behind rather than beside the road, metres. */
const BESIDE = 3;

type Heading = readonly [x: number, z: number];

const between = ([ax, az]: Heading, [bx, bz]: Heading) => Math.atan2(az * bx - ax * bz, ax * bx + az * bz);

/** Point of the route at a distance from its start. */
class Line {
  private readonly at: number[] = [0];

  constructor(private readonly pts: readonly number[]) {
    for (let i = 2; i < pts.length; i += 2)
      this.at.push(this.at.at(-1)! + Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!));
  }

  point(along: number): Heading {
    const { at, pts } = this;
    let i = 1;
    while (i < at.length - 1 && at[i]! < along) i++;
    const span = at[i]! - at[i - 1]!;
    const f = span > 0 ? Math.max(0, Math.min(1, (along - at[i - 1]!) / span)) : 0;
    const k = 2 * i;
    return [pts[k - 2]! + (pts[k]! - pts[k - 2]!) * f, pts[k - 1]! + (pts[k + 1]! - pts[k - 1]!) * f];
  }

  heading(from: number, to: number): Heading {
    const [ax, az] = this.point(from);
    const [bx, bz] = this.point(to);
    return [bx - ax, bz - az];
  }
}

const enter = ({ pts, length }: Edge): Heading => {
  const [dx, dz] = directionAt(pts, 0);
  if (length <= 4) return [dx, dz];
  // The first metres of a way often lie inside the junction.
  let left = Math.min(LOOK, length);
  for (let i = 2; i < pts.length; i += 2) {
    const span = Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
    if (left <= span || i === pts.length - 2) {
      const f = Math.min(1, left / span);
      return [
        pts[i - 2]! + (pts[i]! - pts[i - 2]!) * f - pts[0]!,
        pts[i - 1]! + (pts[i + 1]! - pts[i - 1]!) * f - pts[1]!,
      ];
    }
    left -= span;
  }
  return [dx, dz];
};

export function stepsOf(graph: Graph, legs: Leg[], pts: readonly number[], origin: Origin, pin: Place): Step[] {
  const line = new Line(pts);
  const total = legs.at(-1)!.to;
  const steps: Step[] = [];

  /** The first name from this leg on, unless something else comes first. */
  const streetFrom = (index: number): string => {
    const start = legs[index]!.from;
    for (let i = index; i < legs.length; i++) {
      const { edge, from } = legs[i]!;
      if (from - start > NAMED_WITHIN || (i > index && edge.ring)) break;
      if (edge.name) return edge.name;
    }
    return "";
  };
  const add = (step: Pick<Step, "kind" | "angle" | "at" | "street"> & Partial<Step>) => {
    const [x, z] = line.point(step.at);
    steps.push({ x, z, end: step.at, exit: 0, exits: [], ...step });
  };

  if (origin.heading !== null) {
    const facing: Heading = [-Math.sin(origin.heading), -Math.cos(origin.heading)];
    if (Math.abs(between(facing, line.heading(0, Math.min(LOOK, total)))) > rad(110))
      add({ kind: "uturn", angle: Math.PI, at: 0, street: streetFrom(0) });
  }

  for (let i = 1; i < legs.length;) {
    const last = legs[i - 1]!;
    const next = legs[i]!;

    if (next.edge.ring && !last.edge.ring) {
      i = roundabout(i);
      continue;
    }
    if (last.edge.twin === next.id) {
      add({ kind: "uturn", angle: Math.PI, at: next.from, street: streetFrom(i) });
      i++;
      continue;
    }

    // All the junctions that follow at once.
    let j = i;
    while (j + 1 < legs.length) {
      const { edge, from, to } = legs[j]!;
      const after = legs[j + 1]!;
      if (to - from > CLUSTER || after.edge.ring || edge.twin === after.id) break;
      j++;
    }
    if (!together(i, j)) for (let k = i; k <= j; k++) junction(k, k);
    i = j + 1;
  }

  const [endX, endZ] = line.point(total);
  const [dx, dz] = line.heading(Math.max(0, total - LOOK), total);
  const left = ((pin.x - endX) * dz - (pin.z - endZ) * dx) / (Math.hypot(dx, dz) || 1);
  add({ kind: "arrive", angle: Math.abs(left) < BESIDE ? 0 : Math.sign(left), at: total, street: "" });
  return steps;

  /** Tells several junctions as one, unless the road turns one way and then the other between them. */
  function together(i: number, j: number): boolean {
    if (j === i) return false;
    let one = 0;
    let other = 0;
    for (let k = i; k <= j; k++) {
      const [backX, backZ] = enter(graph.edges[legs[k - 1]!.edge.twin]!);
      const turn = between([-backX, -backZ], enter(legs[k]!.edge));
      if (turn > 0) one += turn;
      else other -= turn;
    }
    if (Math.min(one, other) > STRAIGHT) return false;
    junction(i, j);
    return true;
  }

  /** What there is to say where leg i - 1 ends and leg j begins. */
  function junction(i: number, j: number) {
    const { edge: last, from: began } = legs[i - 1]!;
    const { edge: next, from: over, to: until } = legs[j]!;
    const { from: at } = legs[i]!;
    // Up to the neighbouring junctions, whose own turns do not count here, but never less than a car.
    const before = line.heading(Math.max(0, at - Math.min(LOOK, Math.max(5, at - began))), at);
    const after = line.heading(over, Math.min(total, over + Math.min(LOOK, Math.max(5, until - over))));
    const angle = between(before, after);
    const size = Math.abs(angle);

    const legal: { edge: Edge; angle: number }[] = [];
    let arms = 0;
    for (let k = i; k <= j; k++) {
      const from = legs[k - 1]!;
      const to = legs[k]!;
      arms += graph.nodes[from.edge.to]!.arms - 2;
      for (const id of graph.out[from.edge.to]!) {
        if (id === to.id || id === from.edge.twin || graph.banned.has(turnKey(from.id, id))) continue;
        const edge = graph.edges[id]!;
        legal.push({ edge, angle: between(before, enter(edge)) });
      }
    }
    // Nowhere else to go.
    if (arms <= 0) return;

    const street = streetFrom(j);
    const same = next.name !== "" && next.name === last.name;
    const tell = (kind: Step["kind"]) => add({ kind, angle, at, end: over, street });
    const turn = (usual: keyof typeof DRAWN) => {
      const pointsAt = (kind: keyof typeof DRAWN) => {
        const drawn = Math.sign(angle) * DRAWN[kind];
        return legal.every((other) => Math.abs(other.angle - drawn) > Math.abs(angle - drawn));
      };
      const others = (["slight", "turn", "sharp"] as const)
        .filter((kind) => pointsAt(kind))
        .sort((a, b) => Math.abs(DRAWN[a] - size) - Math.abs(DRAWN[b] - size));
      tell(pointsAt(usual) ? usual : (others[0] ?? usual));
    };
    if (size > BACK) tell("uturn");
    else if (size > SHARP) turn("sharp");
    else if (size > BEND) {
      // The street itself bends, and whatever else is there cannot be driven into.
      if (!(same && legal.length === 0 && size < rad(65))) turn("turn");
    } else {
      const alike = legal.filter((other) => Math.abs(other.angle - angle) < ALIKE && Math.abs(other.angle) < rad(60));
      const straighter = legal.some((other) => Math.abs(other.angle) < size - rad(5));
      const main = legal.some((other) => last.name !== "" && other.edge.name === last.name && next.name !== last.name);
      if (size > STRAIGHT && (straighter || main)) turn("slight");
      else if (alike.length > 0) {
        const nearest = alike.reduce((a, b) => (Math.abs(a.angle - angle) < Math.abs(b.angle - angle) ? a : b));
        // To the left of the other one, or to its right.
        add({ kind: "keep", angle: angle > nearest.angle ? rad(25) : -rad(25), at, end: over, street });
      } else if (main) tell(size > STRAIGHT ? "slight" : "straight");
    }
  }

  /** From the leg that enters a roundabout to the one that leaves it. Returns the leg after that. */
  function roundabout(i: number): number {
    const entry = legs[i]!;
    const before = line.heading(Math.max(0, entry.from - LOOK), entry.from);
    const exits: number[] = [];
    let j = i;
    for (; j < legs.length && legs[j]!.edge.ring; j++) {
      const { edge, id } = legs[j]!;
      for (const out of graph.out[edge.to]!) {
        const other = graph.edges[out]!;
        if (other.ring || graph.banned.has(turnKey(id, out)) || legs[j + 1]?.id === out) continue;
        // Cars that end the route inside go past no more exits.
        if (j + 1 < legs.length) exits.push(between(before, enter(other)));
      }
    }
    // The destination is on the roundabout itself.
    if (j >= legs.length) return j;
    const leaving = legs[j]!;
    const angle = between(before, line.heading(leaving.from, Math.min(total, leaving.from + LOOK)));
    exits.push(angle);
    add({
      kind: "roundabout",
      angle,
      at: entry.from,
      end: leaving.from,
      street: streetFrom(j),
      exit: exits.length,
      exits,
    });
    return j + 1;
  }
}
