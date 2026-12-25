import { describe, expect, test } from "bun:test";
import type { AddressFile } from "@arraona/shared";
import { placeOnRoad, searchAddress } from "../../apps/web/src/shared/addresses";
import { eachPoint, type MapStreet, packRing } from "@arraona/world";

// The published map is generated and not committed, so CI has no copy of it.
const published = Bun.file("public/world/addresses.json");
const hasMap = await published.exists();
const file: AddressFile = hasMap ? await published.json() : { streets: [], landmarks: [] };
const search = (query: string) => searchAddress(file, query, (x, z) => Math.max(Math.abs(x), Math.abs(z)) > 455);
const first = (query: string) => search(query)[0];

describe.skipIf(!hasMap)("doorways on the published map", () => {
  test.each([
    ["Calderón 10", "Carrer de Calderón, 10"],
    ["c/ calderon, 20b", "Carrer de Calderón, 20B"],
    ["calderon 20 B", "Carrer de Calderón, 20B"],
    ["calle calderón nº 11, 3º 2ª, 08201 Sabadell", "Carrer de Calderón, 11"],
    ["rambla 40", "Rambla, 40"],
    ["CARRER CALDRON 12", "Carrer de Calderón, 12"],
    ["carer caldeorn 12", "Carrer de Calderón, 12"],
  ])("%s is the door %s", (query, label) => {
    expect(first(query)).toMatchObject({ label, kind: "door", missing: null });
  });

  test("a number that does not exist goes to the closest one on the same side", () => {
    expect(first("carrer calderon 8")).toMatchObject({
      label: "Carrer de Calderón, 10",
      missing: { number: "8", reason: "absent" },
    });
    expect(first("calderon 7")).toMatchObject({ label: "Carrer de Calderón, 5", missing: { number: "7" } });
  });

  test("a number beyond the end goes to the last one on that side", () => {
    // Streets get longer as the map grows.
    const last = (street: string, parity: number) =>
      file.streets.find(({ name }) => name === street)!.numbers.findLast(({ n }) => parseInt(n) % 2 === parity)!.n;
    expect(first("calderon 9998")).toMatchObject({
      label: `Carrer de Calderón, ${last("Carrer de Calderón", 0)}`,
      missing: { number: "9998" },
    });
    expect(first("rambla 999")).toMatchObject({ label: `Rambla, ${last("Rambla", 1)}`, missing: { number: "999" } });
  });
});

describe.skipIf(!hasMap)("streets and places on the published map", () => {
  test("a street without a number is one of its own doors, halfway", () => {
    const found = first("plaça sant roc")!;
    expect(found).toMatchObject({ label: "Plaça de Sant Roc", kind: "street", missing: null });
    const doors = file.streets.find(({ name }) => name === "Plaça de Sant Roc")!.numbers;
    expect(doors.some(({ x, z }) => x === found.x && z === found.z)).toBe(true);
  });

  test("buildings are found in Catalan and Spanish", () => {
    expect(first("mercat central")).toMatchObject({ label: "Mercat Central", kind: "landmark" });
    expect(first("mercado central")).toMatchObject({ label: "Mercat Central", kind: "landmark" });
    expect(first("ayuntamiento")).toMatchObject({ label: "Ajuntament", kind: "landmark" });
  });

  test("the street type decides between streets of the same name", () => {
    expect(first("passatge colom")?.label).toBe("Passatge de Colom");
    expect(first("c/ colom")?.label).toBe("Carrer de Colom");
    expect(first("pl. sant jaume")?.label).toBe("Plaça de Sant Jaume");
  });

  test.each(["gran via de les corts catalanes 585", "xyzzy", "", "8"])("%p is not in the map", (query) => {
    expect(search(query)).toEqual([]);
  });

  test("half-typed names already lead to the street", () => {
    expect(first("calde")?.label).toBe("Carrer de Calderón");
    expect(first("san felix")?.label).toEndWith("Sant Fèlix");
  });
});

test("streets of the same name in two towns are told apart, and the town can be typed", () => {
  const street = (place: string, x: number) => ({
    name: "Carrer de Sant Jaume",
    place,
    numbers: [{ n: "4", x, z: 0 }],
  });
  const towns: AddressFile = { streets: [street("Sabadell", 0), street("Barberà del Vallès", 2000)], landmarks: [] };
  const labels = (query: string) => searchAddress(towns, query, () => false).map(({ label }) => label);
  expect(labels("sant jaume 4")).toHaveLength(2);
  expect(labels("sant jaume 4 barbera")).toEqual(["Carrer de Sant Jaume, 4 (Barberà del Vallès)"]);
});

// ---------- parking ----------

const way = (name: string, path: number[], extra: Partial<MapStreet> = {}): MapStreet => ({
  id: 1,
  name,
  highway: "residential",
  oneway: false,
  lanes: 2,
  width: 6,
  maxspeed: 30,
  path,
  ...extra,
});
test("two-way streets: on the right, with the door on that side", () => {
  const eastward = [way("Carrer de l'Església", [-50, 0, 50, 0])];
  const south = placeOnRoad(eastward, 10, 8, "Carrer de l' Església")!;
  expect(south).toMatchObject({ x: 10, z: 1.5, detour: false });
  expect(south.heading).toBeCloseTo(-Math.PI / 2);
  const north = placeOnRoad(eastward, 10, -8, "Carrer de l' Església")!;
  expect(north).toMatchObject({ x: 10, z: -1.5 });
  expect(north.heading).toBeCloseTo(Math.PI / 2);
});

test("one-way streets: always with the traffic, clear of the junction", () => {
  const spot = placeOnRoad(
    [way("Carrer de Colom", [0, 50, 0, -50], { oneway: true, lanes: 1 })],
    -8,
    60,
    "Carrer de Colom",
  )!;
  expect(spot).toMatchObject({ x: 0, z: 38 });
  expect(spot.heading).toBeCloseTo(0);
});

test("by the edge of the map the car stays inside", () => {
  const spot = placeOnRoad(
    [way("Carrer de Colom", [-500, 0, -400, 0], { oneway: true, lanes: 1 })],
    -497,
    6,
    "Carrer de Colom",
  )!;
  expect(spot).toMatchObject({ x: -488, z: 0 });
});

test("the named street wins over a closer one; a pedestrian one gives way to the closest with cars", () => {
  const ways = [
    way("Carrer de Gràcia", [-50, 0, 50, 0], { highway: "pedestrian" }),
    way("Carrer de Colom", [-50, 20, 50, 20]),
    way("Carrer del Sol", [-50, -26, 50, -26]),
  ];
  expect(placeOnRoad(ways, 0, 4, "Carrer del Sol")).toMatchObject({ street: "Carrer del Sol", detour: false });
  expect(placeOnRoad(ways, 0, 4, "Carrer de Gràcia")).toMatchObject({ street: "Carrer de Colom", detour: true });
  expect(placeOnRoad([], 0, 0, "Carrer del Sol")).toBeNull();
});

test("a street goes on in the next cell", () => {
  const ways = [
    way("Carrer de Colom", [400, 0, 500, 0], { oneway: true, lanes: 1 }),
    way("Carrer de Colom", [500, 0, 600, 0], { oneway: true, lanes: 1 }),
  ];
  expect(placeOnRoad(ways, 540, 6, "Carrer de Colom")).toMatchObject({ x: 540, z: 0, detour: false });
});

// ---------- map file ----------

test("packed outlines come back within a rounding step, without repeated points", () => {
  const points: number[][] = [];
  eachPoint(packRing([-500, -499.93, -499.98, -499.95, 12.34, 0, 500, 500]), (x, z) => points.push([x, z]));
  expect(points).toHaveLength(3);
  expect(points[1]![0]).toBeCloseTo(12.4);
  expect(points[2]).toEqual([500, 500]);
});
