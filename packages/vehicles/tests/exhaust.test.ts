import { expect, test } from "bun:test";
import { Backfire, type ExhaustSignals } from "../src/powertrain/backfire";

const race = {
  limiter: "ignition" as const,
  shift: "ignition" as const,
  overrunFuel: 0.42,
  retard: 0.55,
  antilag: 0.35,
  catalyst: 0,
  muffler: 0.08,
};
const pull: ExhaustSignals = {
  rpm: 6500,
  redline: 7000,
  throttle: 1,
  plate: 1,
  boost: 1,
  limiting: false,
  upshifting: false,
};
const lift = { ...pull, throttle: 0, plate: 0 };
const limiter = { ...pull, plate: 0, limiting: true };
const shift = { ...pull, plate: 0, upshifting: true };

function advance(exhaust: Backfire, seconds: number, signals: ExhaustSignals, dt = 1 / 120) {
  for (let time = 0; time < seconds - dt / 2; time += dt) exhaust.update(dt, signals);
}

function total(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0);
}

test("cold exhaust cannot ignite a brief lift, while a hot exhaust can", () => {
  const cold = new Backfire(race);
  advance(cold, 0.3, pull);
  advance(cold, 0.3, lift);
  expect(cold.pops).toEqual([]);
  const hot = new Backfire(race);
  advance(hot, 5, pull);
  advance(hot, 0.5, lift);
  expect(hot.pops.length).toBeGreaterThan(0);
  expect(hot.flames.length).toBe(hot.pops.length);
  expect(hot.flames.some((flame) => flame > 0)).toBe(true);
});

test("ignition cuts deliver more unburnt fuel than fuel cuts at the limiter and on shifts", () => {
  for (const [signal, key] of [
    [limiter, "limiter"],
    [shift, "shift"],
  ] as const) {
    const ignition = new Backfire(race);
    const fuel = new Backfire({ ...race, [key]: "fuel" });
    advance(ignition, 5, pull);
    advance(fuel, 5, pull);
    advance(ignition, 0.5, signal);
    advance(fuel, 0.5, signal);
    expect(total(ignition.pops)).toBeGreaterThan(total(fuel.pops));
  }
});

test("catalyst and muffler attenuate sound and visible flame independently", () => {
  const open = new Backfire(race);
  const quiet = new Backfire({ ...race, catalyst: 0.9, muffler: 0.9 });
  for (const exhaust of [open, quiet]) {
    advance(exhaust, 5, pull);
    advance(exhaust, 0.5, limiter);
  }
  expect(total(open.pops)).toBeGreaterThan(total(quiet.pops));
  expect(total(open.flames)).toBeGreaterThan(total(quiet.flames));
});

test("retard and antilag leave more combustible fuel in a hot exhaust", () => {
  const clean = new Backfire({ ...race, overrunFuel: 0, retard: 0, antilag: 0 });
  const aggressive = new Backfire({ ...race, overrunFuel: 0, retard: 0.8, antilag: 0.8 });
  for (const exhaust of [clean, aggressive]) {
    advance(exhaust, 5, pull);
    advance(exhaust, 1, { ...lift, throttle: 0.2 });
  }
  expect(total(aggressive.pops)).toBeGreaterThan(total(clean.pops));
});

test("shutoff clears pending events and the exhaust cools before restarting", () => {
  const exhaust = new Backfire(race);
  advance(exhaust, 5, pull);
  advance(exhaust, 0.5, lift);
  expect(exhaust.pops.length).toBeGreaterThan(0);
  exhaust.quiet();
  expect(exhaust.pops).toEqual([]);
  expect(exhaust.flames).toEqual([]);
  advance(exhaust, 0.3, lift);
  expect(exhaust.pops).toEqual([]);
});

test("fixed integration produces the same events at different frame rates", () => {
  const fine = new Backfire(race);
  const coarse = new Backfire(race);
  for (const [exhaust, dt] of [
    [fine, 1 / 120],
    [coarse, 1 / 60],
  ] as const) {
    advance(exhaust, 5, pull, dt);
    advance(exhaust, 0.5, lift, dt);
  }
  expect(coarse.pops).toEqual(fine.pops);
  expect(coarse.flames).toEqual(fine.flames);
});
