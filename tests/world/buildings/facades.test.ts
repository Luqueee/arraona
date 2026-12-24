import { expect, test } from "bun:test";
import { buildBuildings, type Chunked } from "@arraona/engine";
import { TERRAIN_N, type BuildingPart } from "@arraona/shared";

const terrain = new Float32Array(TERRAIN_N * TERRAIN_N);

function part(overrides: Partial<BuildingPart> = {}): BuildingPart {
  return {
    id: "facade.1",
    ref: "facade",
    use: "residential",
    year: 2005,
    floors: 2,
    y0: 0,
    y1: 7,
    roof: { kind: "flat", ridgeY: 7, axis: 0, color: "#999999" },
    ring: [0, 0, 0, 8, 12, 8, 12, 0],
    holes: [],
    edges: [
      { k: "party", lo: 0 },
      { k: "street", lo: 0 },
      { k: "party", lo: 0 },
      { k: "party", lo: 0 },
    ],
    ...overrides,
  };
}

function build(parts: BuildingPart[]) {
  const generator = buildBuildings(parts, terrain);
  let result = generator.next();
  while (!result.done) result = generator.next();
  return result.value;
}

function attribute(chunk: Chunked, name: string) {
  const found = chunk.attributes.find((entry) => entry.name === name);
  if (!found) throw new Error(`Missing ${name} geometry attribute`);
  return found.array;
}

test("only the Rambla front of Casal Oliver has five recessed arches under a shared balcony", () => {
  const ref = "5998023DF2959H";
  const front = (suffix: number) =>
    build([
      part({
        id: `${ref}.${suffix}`,
        ref,
        ring: [0, 0, 0, 20, 10, 20, 10, 0],
        edges: [{ k: "street", lo: 0 }, ...Array.from({ length: 3 }, () => ({ k: "party" as const, lo: 0 }))],
        floors: 3,
        y1: 15.48,
        roof: { kind: "flat", ridgeY: 15.48, axis: 0, color: "#999999" },
      }),
    ]);
  const { facade, solid, rail } = front(6);
  const back = attribute(facade!, "position");
  const recessed = (x: number) => Math.abs(x - 1.2) < 0.001;
  const start = back.findIndex((x, i) => i % 3 === 0 && recessed(x));
  expect(start).toBeGreaterThanOrEqual(0);
  expect(back[start + 5]! - back[start + 2]!).toBeCloseTo(20);
  expect(attribute(facade!, "aCell")[(start / 3) * 4]! / 1000).toBeCloseTo(4);
  const stone = attribute(solid!, "position");
  const crowns = new Set<number>();
  for (let i = 0; i < stone.length; i += 12) {
    if (recessed(stone[i]!) && stone[i + 9] === 0 && stone[i + 1]! > 5 && stone[i + 1]! < 5.5)
      crowns.add(Math.floor(stone[i + 2]! / 4));
  }
  expect([...crowns]).toEqual([0, 1, 2, 3, 4]);
  const rails = attribute(rail!, "position");
  expect(rails.some((z, i) => i % 12 === 2 && Math.abs(rails[i + 3]! - z - 10.7) < 0.01)).toBe(true);
  expect(attribute(front(5).facade!, "position").some((x, i) => i % 3 === 0 && recessed(x))).toBe(false);
});

interface Aperture {
  left: number;
  right: number;
  bottom: number;
  type: number;
  trim: number;
  frame: number[];
  shutter: number;
  wall: number[];
}

// Decode the shader's facade panels into actual opening rectangles on the street-facing plane.
function openings(chunk: Chunked | null, z = 8) {
  if (!chunk) throw new Error("Missing facade geometry");
  const position = attribute(chunk, "position");
  const cell = attribute(chunk, "aCell");
  const open = attribute(chunk, "aOpen");
  const trim = attribute(chunk, "aTrim");
  const frame = attribute(chunk, "aFrame");
  const shutter = attribute(chunk, "aShutter");
  const wall = attribute(chunk, "aWall");
  const result: Aperture[] = [];
  for (let vertex = 0; vertex < position.length / 3; vertex += 4) {
    const p = vertex * 3;
    if (Math.abs(position[p + 2]! - z) > 0.01 || Math.abs(position[p + 5]! - z) > 0.01) continue;
    const a = vertex * 4;
    const type = open[a + 3]!;
    if (!type) continue;
    const x0 = position[p]!;
    const x1 = position[p + 3]!;
    const y0 = position[p + 1]!;
    const y1 = position[p + 7]!;
    const cellW = cell[a]! / 1000;
    const cellH = cell[a + 1]! / 1000;
    const width = cell[a + 2]! / 1000;
    const nx = Math.max(1, Math.round(Math.abs(x1 - x0) / cellW));
    const ny = Math.max(1, Math.round((y1 - y0) / cellH));
    for (let row = 0; row < ny; row++) {
      for (let col = 0; col < nx; col++) {
        const center = x0 + ((x1 - x0) * (col + 0.5)) / nx;
        const bottom = y0 + row * cellH + open[a]! / 1000;
        result.push({
          left: center - width / 2,
          right: center + width / 2,
          bottom,
          type,
          trim: trim[a + 3]!,
          frame: Array.from(frame.slice(a, a + 3)),
          shutter: shutter[a + 3]!,
          wall: Array.from(wall.slice(a, a + 4)),
        });
      }
    }
  }
  return result;
}

const upper = (chunk: Chunked | null) => openings(chunk).filter((opening) => opening.bottom > 3);
const ground = (chunk: Chunked | null) => openings(chunk).filter((opening) => opening.bottom < 2);
const features = (chunk: Chunked | null) =>
  upper(chunk).map(({ type, trim, frame, shutter }) => ({ type, trim, frame, shutter }));

function residence(year: number, floors = 2) {
  const height = floors === 2 ? 7 : floors * 3.2 + 0.6;
  return part({ year, floors, y1: height, roof: { kind: "flat", ridgeY: height, axis: 0, color: "#999999" } });
}

test("residential eras have visibly distinct opening treatments and stable year boundaries", () => {
  const facade = (year: number) => build([residence(year)]).facade;
  const old = features(facade(1930));
  const postwar = features(facade(1960));
  const recent = features(facade(2005));
  expect(old.length).toBeGreaterThan(0);
  expect(postwar.length).toBeGreaterThan(0);
  expect(recent.length).toBeGreaterThan(0);
  expect(old).not.toEqual(postwar);
  expect(old).not.toEqual(recent);
  expect(postwar).not.toEqual(recent);
  expect(features(facade(1949))).not.toEqual(features(facade(1950)));
  expect(features(facade(1950))).toEqual(postwar);
  expect(features(facade(1987))).toEqual(postwar);
  expect(features(facade(1987))).not.toEqual(features(facade(1988)));
  expect(features(facade(1988))).toEqual(recent);
});

test("recent houses have individual access and narrower openings than aligned apartment modules", () => {
  const house = build([residence(2005, 2)]);
  const block = build([residence(2005, 8)]);
  const houseUpper = upper(house.facade);
  const blockUpper = upper(block.facade);
  expect(houseUpper.length).toBeGreaterThan(0);
  expect(blockUpper.length).toBeGreaterThan(houseUpper.length);
  expect(Math.max(...houseUpper.map((o) => o.right - o.left))).toBeLessThan(
    Math.max(...blockUpper.map((o) => o.right - o.left)),
  );
  const houseGround = ground(house.facade);
  expect(houseGround.filter((o) => o.type === 6 || o.type === 12)).toHaveLength(1);
  expect(houseGround.some((o) => o.type === 4 || o.type === 7)).toBe(false);
  const rows = new Map<number, number[]>();
  for (const o of blockUpper) {
    const row = Math.round(o.bottom * 100);
    rows.set(row, [...(rows.get(row) ?? []), Math.round((o.left + o.right) * 50)]);
  }
  const layouts = [...rows.values()].filter((row) => row.length > 1);
  expect(layouts.length).toBeGreaterThan(1);
  expect(layouts[0]).toEqual(layouts[1]);
  if (house.rail) {
    const positions = attribute(house.rail, "position");
    for (let i = 0; i < positions.length; i += 12) {
      const xs = [positions[i]!, positions[i + 3]!, positions[i + 6]!, positions[i + 9]!];
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(8);
    }
  }
});

test("three storeys use the apartment scale at each era boundary", () => {
  for (const year of [1949, 1950, 1987, 1988, 2005]) {
    const house = upper(build([residence(year, 2)]).facade);
    const block = upper(build([residence(year, 3)]).facade);
    expect(house.length).toBeGreaterThan(0);
    expect(block.length).toBeGreaterThan(0);
    expect([block[0]!.type, Math.round((block[0]!.right - block[0]!.left) * 100), block[0]!.trim]).not.toEqual([
      house[0]!.type,
      Math.round((house[0]!.right - house[0]!.left) * 100),
      house[0]!.trim,
    ]);
  }
});

test("landmarks, offices and industrial buildings retain their distinct facade treatments", () => {
  const church = part({ landmark: "Església de Sant Fèlix" });
  const churchAsPublic = { ...church, use: "public" as const };
  expect(build([church]).facade).toEqual(build([churchAsPublic]).facade);
  const office = upper(build([part({ use: "office", floors: 3, y1: 10 })]).facade);
  const factory = openings(build([part({ use: "industrial", floors: 3, y1: 10 })]).facade);
  expect(office.some((o) => o.type === 8)).toBe(true);
  expect(factory.some((o) => o.type === 11 || o.type === 7)).toBe(true);
});

test("a narrow front keeps one entrance and its openings inside the corners", () => {
  const narrow = part({
    ring: [0, 0, 0, 8, 2.2, 8, 2.2, 0],
    edges: [
      { k: "street", lo: 0 },
      { k: "street", lo: 0 },
      { k: "street", lo: 0 },
      { k: "party", lo: 0 },
    ],
  });
  const all = openings(build([narrow]).facade);
  const entrances = all.filter((o) => o.bottom < 2 && (o.type === 6 || o.type === 12));
  expect(entrances).toHaveLength(1);
  for (const o of all) {
    expect(o.left).toBeGreaterThanOrEqual(-0.01);
    expect(o.right).toBeLessThanOrEqual(2.21);
    if (o.bottom < 2 && o !== entrances[0]) {
      expect(o.right <= entrances[0]!.left || o.left >= entrances[0]!.right).toBe(true);
    }
  }
});

test("a passage stays clear and a party wall remains blind", () => {
  const block = part({
    floors: 3,
    y1: 10,
    roof: { kind: "flat", ridgeY: 10, axis: 0, color: "#999999" },
    passages: [{ ring: [4, 0, 4, 8, 8, 8, 8, 0], holes: [], ceiling: 3.2 }],
  });
  const facade = build([block]).facade;
  const front = openings(facade);
  expect(front.length).toBeGreaterThan(0);
  expect(front.some((o) => o.bottom < 3.2 && o.left < 8 && o.right > 4)).toBe(false);
  // The opposite, explicitly party-classified edge must not acquire openings.
  expect(openings(facade, 0)).toHaveLength(0);
});

test("rebuilding a multi-height parcel repeats finishes and aligns common storeys", () => {
  const lower = part({ id: "parcel.low", ref: "parcel", floors: 3, y1: 10, ring: [0, 0, 0, 8, 12, 8, 12, 0] });
  const taller = part({ id: "parcel.high", ref: "parcel", floors: 5, y1: 16.4, ring: [12, 0, 12, 8, 24, 8, 24, 0] });
  const first = build([lower, taller]);
  const second = build([lower, taller]);
  expect(first).toEqual(second);
  const all = upper(first.facade);
  const low = all.filter((o) => o.right <= 12.01);
  const high = all.filter((o) => o.left >= 11.99 && o.bottom < 9);
  expect(low.length).toBeGreaterThan(0);
  expect(high.length).toBeGreaterThan(0);
  expect(low[0]!.wall).toEqual(high[0]!.wall);
  const levels = (items: typeof all) =>
    [...new Set(items.map((o) => Math.round(o.bottom * 100)))].sort((a, b) => a - b);
  expect(levels(high)).toEqual(levels(low));
});
