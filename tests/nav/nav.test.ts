import { expect, test } from "bun:test";
import type { CellId, Ring } from "../../app/game/contracts";
import { Announcer } from "../../app/game/nav/announcer";
import { buildGraph, type Graph, type Roads } from "../../app/game/nav/graph";
import { secondsToSay } from "../../app/game/nav/phrases";
import { planRoute } from "../../app/game/nav/route";

type Street = Roads["streets"][number];
const street = (id: number, name: string, path: Ring, extra: Partial<Street> = {}): Street => ({
  id,
  name,
  highway: "residential",
  oneway: false,
  lanes: 1,
  width: 6,
  maxspeed: 50,
  path,
  ...extra,
});
const townOf = (streets: Street[], turns: Roads["turns"] = [], id: CellId = "0_0") =>
  buildGraph(new Map([[id, { streets, signals: [], turns }]]));
const plan = (graph: Graph, from: [number, number], to: [number, number], heading: number | null = null) =>
  planRoute(graph, { x: from[0], z: from[1], heading }, { x: to[0], z: to[1] }, { x: to[0], z: to[1] });

/** A block of 100 m: north (z = 0), south (z = 100), west (x = 0) and east (x = 100), each with 50 m of tail. */
const block = (extra: Partial<Record<"n" | "s" | "w" | "e", Partial<Street>>> = {}) => [
  street(1, "Nord", [-50, 0, 0, 0, 100, 0, 150, 0], extra.n),
  street(2, "Sud", [-50, 100, 0, 100, 100, 100, 150, 100], extra.s),
  street(3, "Oest", [0, -50, 0, 0, 0, 100, 0, 150], extra.w),
  street(4, "Est", [100, -50, 100, 0, 100, 100, 100, 150], extra.e),
];

test("a one-way street is only driven its way, and a route may have to go round for it", () => {
  const straight = plan(townOf(block()), [10, 0], [90, 0])!;
  expect(straight.length).toBeCloseTo(80);
  const round = plan(townOf(block({ n: { oneway: true, path: [150, 0, 100, 0, 0, 0, -50, 0] } })), [10, 0], [90, 0])!;
  expect(round.length).toBeGreaterThan(250);
});

test("forbidden turns are not taken, and an obligatory direction leaves no other", () => {
  const free = plan(townOf(block()), [-40, 0], [0, 90])!;
  expect(free.length).toBeCloseTo(130);
  const no = plan(townOf(block(), [{ from: 1, to: 3, x: 0, z: 0 }]), [-40, 0], [0, 90])!;
  expect(no.length).toBeCloseTo(350);
  const only = plan(townOf(block(), [{ from: 1, to: 1, x: 0, z: 0, only: true }]), [-40, 0], [0, 90])!;
  expect(only.length).toBeCloseTo(350);
});

test("a street that crosses above another one without a junction does not lead into it", () => {
  const graph = townOf([street(1, "Pont", [-50, 0, 50, 0]), street(2, "Sota", [0, -50, 0, 50])]);
  // The closest street that can be reached is the bridge itself.
  expect(plan(graph, [-40, 0], [0, 40])!.via).toBe("Pont");
});

test("the end of the map is no way through, and no destination", () => {
  const graph = townOf([street(1, "Fora", [400, 0, 500, 0])]);
  const route = plan(graph, [410, 0], [500, 0])!;
  expect(route.line.at(-2)).toBeLessThan(470);
});

test("whoever drives against a one-way street is taken on to its end, and whoever parks the right way is not", () => {
  const graph = townOf(block({ n: { oneway: true, path: [150, 0, 100, 0, 0, 0, -50, 0] } }));
  // East, against the traffic.
  const wrong = plan(graph, [50, 0], [100, 90], -Math.PI / 2)!;
  expect(wrong.wrong).toBeCloseTo(50);
  expect(wrong.length).toBeCloseTo(140);
  expect(plan(graph, [50, 0], [100, 90], Math.PI / 2)!.wrong).toBe(0);
});

test("turns are told with their side and street, a bend without side streets is not", () => {
  const steps = plan(townOf(block()), [-40, 0], [0, 90])!.steps;
  expect(steps.map(({ kind, street: name }) => [kind, name])).toEqual([
    ["turn", "Oest"],
    ["arrive", ""],
  ]);
  // East and then south: to the right.
  expect(steps[0]!.angle).toBeLessThan(-1.4);
  const bend = plan(townOf([street(1, "Colze", [0, 0, 100, 0, 100, 100])]), [10, 0], [100, 90])!;
  expect(bend.steps.map(({ kind }) => kind)).toEqual(["arrive"]);
});

test("exits of a roundabout are counted from the entry, and the ones that only lead in are not", () => {
  const ring = (id: number, path: Ring) => street(id, "", path, { oneway: true, roundabout: true });
  const graph = townOf([
    // Anticlockwise as seen on the map: south, east, north, west.
    ring(1, [0, 20, 20, 0]),
    ring(2, [20, 0, 0, -20]),
    ring(3, [0, -20, -20, 0]),
    ring(4, [-20, 0, 0, 20]),
    street(5, "Sud", [0, 120, 0, 20]),
    street(6, "Est", [120, 0, 20, 0], { oneway: true }),
    street(7, "Nord", [0, -20, 0, -120]),
    street(8, "Oest", [-20, 0, -120, 0]),
  ]);
  const [step] = plan(graph, [0, 100], [-100, 0])!.steps;
  expect(step).toMatchObject({ kind: "roundabout", exit: 2, street: "Oest" });
  expect(step!.angle).toBeCloseTo(Math.PI / 2, 1);
});

test("every turn is announced in time from walking pace to 150 km/h", () => {
  const long = [street(1, "Llarga", [-450, 0, 100, 0, 200, 0]), street(2, "Creuada", [100, -300, 100, 0, 100, 300])];
  const route = plan(townOf(long), [-440, 0], [100, 250])!;
  for (const kmh of [20, 50, 90, 150]) {
    const announcer = new Announcer();
    const speed = kmh / 3.6;
    let quiet = 0;
    let told = 0;
    for (let t = 0; t * speed < route.steps[0]!.at; t += 0.05) {
      if (t < quiet) continue;
      const left = route.steps[0]!.at - t * speed;
      const phrase = announcer.next(route, 0, left, speed, t);
      if (!phrase) continue;
      quiet = t + secondsToSay(phrase);
      told++;
      expect(left / speed).toBeGreaterThan(secondsToSay(phrase));
    }
    expect(told).toBeGreaterThanOrEqual(2);
    expect(told).toBeLessThanOrEqual(4);
  }
});
