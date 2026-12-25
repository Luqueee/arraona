import { expect, test } from "bun:test";
import { CARS, type CarId, type CarMod } from "@arraona/shared";
import { Drivetrain, specOf, type CarSpec } from "@arraona/vehicles";
import { checkedEngine } from "@tools/vehicles/engines";

const catalog: CarMod[] = await Bun.file("public/race-cars/cars.json").json();
const local = Bun.file("mods/catalog.json");
const installed: CarMod[] = (await local.exists()) ? await Bun.file("mods/cars.json").json() : [];
const stock = specOf("vallesa", null).engine;

test("invalid variants identify the offending car instead of borrowing its base engine", () => {
  const { id } = stock;
  for (const data of [
    undefined,
    { ...stock, id: "other" },
    { ...stock, torque: [...stock.torque].reverse() },
    { ...stock, torque: [stock.torque[0], ...stock.torque] },
    { ...stock, maxBoost: 0.2 },
    { ...stock, synthesis: undefined },
  ]) {
    expect(() => checkedEngine(id, data, new Set())).toThrow(id);
  }
  expect(() => checkedEngine(id, stock, new Set([id]))).toThrow(/vallesa: duplicate/);
});

test("a second calibration cannot change the stock curve or its voice", () => {
  const variant = checkedEngine("tuned", { ...stock, id: "tuned" }, new Set());
  variant.torque[1]![1] *= 2;
  variant.synthesis.tone[0] *= 2;
  expect(stock.torque[1]![1]).not.toBe(variant.torque[1]![1]);
  expect(stock.synthesis.tone[0]).not.toBe(variant.synthesis.tone[0]);
});

test("each installed engine, including its curve, limits and compressor stages, reaches the driving spec intact", async () => {
  const seen = new Set<string>();
  for (const id of Object.keys(CARS) as CarId[]) {
    const source = await Bun.file(`packages/vehicles/engines/${id}.json`).json();
    expect(specOf(id, null).engine).toEqual(checkedEngine(id, source, seen));
  }
  for (const [dir, cars] of [
    ["public/race-cars", catalog],
    ["mods", installed],
  ] as const) {
    const file = Bun.file(`${dir}/catalog.json`);
    if (!(await file.exists())) continue;
    const sources: CarMod[] = await file.json();
    expect(cars.map((car) => car.id)).toEqual(sources.map((car) => car.id));
    for (const car of cars) {
      const source = await Bun.file(`${dir}/${car.id}/engine.json`).json();
      expect(specOf(car.base, car).engine).toEqual(checkedEngine(car.id, source, seen));
    }
  }
});

function pull({ engine, gearbox }: CarSpec) {
  const { backfire } = new Drivetrain(engine, gearbox);
  const signals = {
    rpm: engine.redline * 0.96,
    redline: engine.redline,
    boost: engine.maxBoost ? 1 : 0,
    throttle: 1,
    plate: 1,
    limiting: false,
    upshifting: false,
  };
  for (let i = 0; i < 720; i++) backfire.update(1 / 120, signals);
  signals.upshifting = true;
  signals.plate = 0;
  for (let i = 0; i < 18; i++) backfire.update(1 / 120, signals);
  signals.upshifting = false;
  signals.throttle = 0;
  for (let i = 0; i < 60; i++) backfire.update(1 / 120, signals);
  return backfire;
}

test("a naturally aspirated road car has neither a release valve nor programmed bangs", () => {
  expect(stock.release).toBe("none");
  expect(pull(specOf("vallesa", null)).pops).toEqual([]);
});
const supra = installed.find((car) => car.id === "toyota-supra-rz");
test.skipIf(!supra)("stock Japanese Supra recirculates at full boost without exhaust events", () => {
  const spec = specOf(supra!.base, supra!);
  expect(spec.engine.release).toBe("recirculating");
  expect(spec.engine.aspiration).toBe("sequential");
  const exhaust = pull(spec);
  expect(exhaust.pops).toEqual([]);
  expect(exhaust.flames).toEqual([]);
});

test("a modified turbo can pop without passing a visible flame through its exhaust", () => {
  const car = catalog.find((car) => car.id === "nissan-skyline-r34")!;
  const spec = specOf(car.base, car);
  expect(spec.engine.maxBoost).toBeGreaterThan(0);
  const exhaust = pull(spec);
  expect(exhaust.pops.some((v) => v > 0)).toBe(true);
  expect(exhaust.flames.every((v) => v === 0)).toBe(true);
});

test("hot naturally aspirated competition exhaust can ignite without any boost", () => {
  const car = catalog.find((car) => car.id === "mazda-787b")!;
  const spec = specOf(car.base, car);
  expect(spec.engine.maxBoost).toBe(0);
  expect(pull(spec).pops.some((v) => v > 0)).toBe(true);
});
