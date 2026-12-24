import { CAR, HALF } from "../contracts";
import type { Placed, Ring, WorldData } from "../contracts";
import type { GroundHeight } from "./physics/colliders";
import { StreetIndex } from "./streetIndex";

export interface ParkedCar {
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  paint: string;
  /** Knocked out of its place and still moving: its pose changes every step. */
  loose?: boolean;
}

const OCCUPANCY = 0.6;
/** Bays beside the kerb stay empty from here behind the player's car to here ahead of it, so that it can pull out. */
const CLEAR_BEHIND = 7.5;
const CLEAR_AHEAD = 18;
/** Bays this much to one side are in the same row. */
const SAME_ROW = 3.5;
/** Two bays closer than this cannot both hold a car. */
const MIN_SPACING = 2.05;
/** A starting bay has its street within this many metres... */
const STREET_REACH = 12;
/** ...and running along it, give or take this angle. */
const PARALLEL = Math.cos(0.45);

/** What people around here actually drive, repeated by how common it is. */
const PAINTS = [
  "#e9eae8",
  "#e9eae8",
  "#e9eae8",
  "#dfe0de",
  "#8b9094",
  "#8b9094",
  "#a9adb0",
  "#5d6266",
  "#5d6266",
  "#17191b",
  "#17191b",
  "#24272a",
  "#1f3a5f",
  "#2c4f7c",
  "#7a1c1a",
  "#a3211c",
  "#5c6b55",
  "#b9a98a",
];

function insideRing(ring: Ring, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!;
    const zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi) + ring[i]!) inside = !inside;
  }
  return inside;
}

const covers = (area: { ring: Ring; holes: Ring[] }, x: number, z: number) =>
  insideRing(area.ring, x, z) && !area.holes.some((hole) => insideRing(hole, x, z));

/** Stable pseudo-random value in [0, 1) for a place in the city. */
function hash(x: number, z: number, salt: number): number {
  let h = (Math.round(x * 10) * 374761393 + Math.round(z * 10) * 668265263 + salt * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The point `side` metres to the right and `along` metres ahead of a placed object. */
const beside = ({ x, z, heading }: Placed, side: number, along: number): [x: number, z: number] => [
  x + Math.cos(heading) * side - Math.sin(heading) * along,
  z - Math.sin(heading) * side - Math.cos(heading) * along,
];

/** Gives a parked car the height and the tilt of the ground under its four wheels, on the level where it is. */
export function standOn(car: Omit<ParkedCar, "paint" | "loose">, groundHeight: GroundHeight) {
  const { x, y, z } = car;
  const rx = (Math.cos(car.heading) * CAR.track) / 2;
  const rz = (-Math.sin(car.heading) * CAR.track) / 2;
  const fx = (-Math.sin(car.heading) * CAR.wheelbase) / 2;
  const fz = (-Math.cos(car.heading) * CAR.wheelbase) / 2;
  const frontLeft = groundHeight(x - rx + fx, z - rz + fz, y);
  const frontRight = groundHeight(x + rx + fx, z + rz + fz, y);
  const rearLeft = groundHeight(x - rx - fx, z - rz - fz, y);
  const rearRight = groundHeight(x + rx - fx, z + rz - fz, y);
  car.y = (frontLeft + frontRight + rearLeft + rearRight) / 4;
  car.pitch = Math.atan((frontLeft + frontRight - rearLeft - rearRight) / 2 / CAR.wheelbase);
  car.roll = Math.atan((frontRight + rearRight - frontLeft - rearLeft) / 2 / CAR.track);
}

/** The bay nearest to this point that lies along its street, so the first move is simply to pull out. */
const near = { x: 0, z: 0 };
export function chooseStart({ streets, buildings }: Pick<WorldData, "streets" | "buildings">): Placed {
  const index = new StreetIndex(streets.ways);
  const bays = [...streets.parking].sort(
    (a, b) => Math.hypot(a.x - near.x, a.z - near.z) - Math.hypot(b.x - near.x, b.z - near.z),
  );
  const kerbside = bays.find(
    ({ x, z, heading }) =>
      index.nearest(x, z, STREET_REACH, "drivable") &&
      Math.abs(Math.cos(index.hit.heading - heading)) > PARALLEL &&
      !buildings.parts.some((part) => covers(part, x, z)),
  );
  const start = kerbside ?? bays[0];
  if (!start) throw new Error("streets.json has no parking bays");
  return start;
}

/** Fills a fixed share of the bays, the same ones on every visit, leaving room around the start if there is one. */
export function fillBays(
  { streets }: Pick<WorldData, "streets">,
  start: Placed | null,
  groundHeight: (x: number, z: number) => number,
): ParkedCar[] {
  const usable: Placed[] = [];
  const pullsOutBeside = (bay: Placed) => {
    if (!start) return false;
    const sin = Math.sin(start.heading);
    const cos = Math.cos(start.heading);
    const ahead = (start.x - bay.x) * sin + (start.z - bay.z) * cos;
    const aside = (bay.x - start.x) * cos + (start.z - bay.z) * sin;
    return Math.abs(aside) < SAME_ROW && ahead > -CLEAR_BEHIND && ahead < CLEAR_AHEAD;
  };
  for (const bay of streets.parking) {
    if (Math.max(Math.abs(bay.x), Math.abs(bay.z)) > HALF - 8) continue;
    if (pullsOutBeside(bay)) continue;
    if (usable.some((other) => Math.hypot(bay.x - other.x, bay.z - other.z) < MIN_SPACING)) continue;
    usable.push(bay);
  }
  usable.sort((a, b) => hash(a.x, a.z, 1) - hash(b.x, b.z, 1));
  return usable.slice(0, Math.round(usable.length * OCCUPANCY)).map((bay) => {
    // Nobody parks dead centre or perfectly straight.
    const [x, z] = beside(bay, (hash(bay.x, bay.z, 2) - 0.5) * 0.14, (hash(bay.x, bay.z, 3) - 0.5) * 0.4);
    const heading = bay.heading + (hash(bay.x, bay.z, 4) - 0.5) * 0.05;
    const paint = PAINTS[Math.floor(hash(bay.x, bay.z, 5) * PAINTS.length)]!;
    const car: ParkedCar = { x, y: 0, z, heading, pitch: 0, roll: 0, paint };
    standOn(car, groundHeight);
    return car;
  });
}
