/**
 * Track tests: drives the real simulation on a flat plane and compares it with what the magazines measured.
 *
 *   bun run test:driving [mod or car] [part of a test's name]
 *
 * With a mod that has a `reference.json` beside its model, every figure is printed against its reference.
 */
import RAPIER from "@dimforge/rapier3d-compat";
import { CARS } from "../../app/game/contracts";
import type { CarId, CarMod } from "../../app/game/contracts";
import { specOf } from "../../app/game/player/carSpecs";
import type { CarSpec } from "../../app/game/player/carSpecs";
import type { CellPhysics } from "../../app/game/player/physics/cellPhysics";
import { STEP, Simulation, idleControls } from "../../app/game/player/simulation";
import type { Controls } from "../../app/game/player/simulation";
import { packStreets } from "../../app/game/player/streetIndex";
import { rasterSurfaces } from "../../app/game/player/surfaceMap";

const G = 9.81;
const KMH = 3.6;
const MPH = 1.609344;
const DEG = 180 / Math.PI;
/** Speed at which the tester lets the rear wheels turn on the starting line, m/s. */
const SPIN_OFF_THE_LINE = 7;
/** Tests that a figure passes with, relative. */
const TOLERANCE = 0.05;

interface Reference {
  export: Record<string, { value?: number; s?: [number, number]; kmh?: [number, number] }>;
  japanese: Record<string, number>;
  rolling: Record<string, Record<string, number>>;
}

const [which = "supra", only = ""] = process.argv.slice(2);
const root = `${import.meta.dir}/../..`;
const raceCars: CarMod[] = await Bun.file(`${root}/public/race-cars/cars.json`).json();
const modsFile = Bun.file(`${root}/mods/cars.json`);
const mods: CarMod[] = (await modsFile.exists()) ? await modsFile.json() : [];
const mod = [...raceCars, ...mods].find(({ id }) => id === which) ?? null;
if (!mod && !Object.hasOwn(CARS, which)) throw new Error(`No car called ${which}`);
const spec = specOf(mod ? mod.base : (which as CarId), mod);
const file = Bun.file(`${root}/mods/${which}/reference.json`);
const tests = (await file.exists()) ? (await file.json()).tests : null;
const reference: Reference | null = tests && {
  export: tests.export,
  japanese: tests.japanese_280hp_final_3_266,
  rolling: tests.japanese_280hp_final_3_266.rolling_s,
};

await RAPIER.init();

/** A square of asphalt of 16 km without walls. */
function track(car: CarSpec): Simulation {
  const far = 8000;
  const ground = {
    positions: new Float32Array([-far, 0, -far, -far, 0, far, far, 0, far, far, 0, -far]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
  const physics: CellPhysics = {
    tiles: [{ ground, walls: null, shapes: new Float32Array(0), bounds: [-far, far, -far, far] }],
    props: { kinds: new Uint8Array(0), places: new Float32Array(0), variants: new Uint8Array(0) },
    surfaces: rasterSurfaces([]),
    streets: packStreets([]),
    parked: [],
    start: null,
    lowest: 0,
  };
  // A map without cells has no end.
  const map = { cells: [], loaded: [{ id: "0_0" as const, x: 0, z: 0, physics }], groundHeight: () => 0 };
  return new Simulation(RAPIER, map, { x: 0, z: 0, heading: 0 }, car);
}

type Driver = (controls: Controls, t: number) => boolean | void;

/** Drives until the driver says so. @returns the seconds it took, or NaN after `limit`. */
function drive(sim: Simulation, limit: number, driver: Driver): number {
  const controls: Controls = { ...idleControls, keys: false };
  for (let t = 0; t < limit; t += STEP) {
    if (driver(controls, t)) return t;
    sim.step(controls);
  }
  return NaN;
}

/** Steers back to the line x = 0. */
function straight(sim: Simulation, controls: Controls) {
  const { position, vehicle } = { position: sim.vehicle.position, vehicle: sim.vehicle };
  controls.steer = clamp(position.x * 0.02 - Math.sin(vehicle.heading) * 1.5, -0.3, 0.3);
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The right foot of a test driver: as much throttle as the rear tyres take, and some wheelspin to keep the revs up off the line. */
function squeeze(sim: Simulation, controls: Controls) {
  const { wheels, speed, spec: car } = sim.vehicle;
  const spinning = ((wheels[2]!.omega + wheels[3]!.omega) / 2) * car.tyres.radius[1] - speed;
  const allowed = Math.max(1.1 * car.tyres.peakSlip * speed, SPIN_OFF_THE_LINE - speed);
  controls.forward = clamp(controls.forward + clamp(allowed - spinning, -2, 2) * 5 * STEP, 0.3, 1);
}

/** Brings the car to a steady `speed` in a straight line, m/s. */
function cruise(sim: Simulation, speed: number, gear?: number) {
  const { vehicle } = sim;
  vehicle.drivetrain.manual = gear !== undefined;
  vehicle.body.setLinvel({ x: 0, y: 0, z: -speed }, true);
  for (const wheel of vehicle.wheels) wheel.omega = speed / vehicle.spec.tyres.radius[wheel.front ? 0 : 1];
  if (gear !== undefined) vehicle.drivetrain.gear = gear;
  drive(sim, 2.5, (c) => {
    straight(sim, c);
    c.forward = clamp(0.12 + (speed - vehicle.speed) * 0.8, 0, 1);
  });
}

interface Row {
  name: string;
  measured: number;
  unit: string;
  /** What it should be, or the ends of a range. */
  wanted?: number | readonly [number, number] | undefined;
  note?: string;
}

const rows: Row[] = [];
function report(row: Row) {
  rows.push(row);
  const { name, measured, unit, wanted, note = "" } = row;
  const [low, high] = typeof wanted === "number" ? [wanted, wanted] : (wanted ?? [NaN, NaN]);
  const off = measured < low ? measured / low - 1 : measured > high ? measured / high - 1 : 0;
  const target = wanted === undefined ? "" : low === high ? `${low}` : `${low}-${high}`;
  const verdict =
    wanted === undefined
      ? ""
      : `${off >= 0 ? "+" : ""}${(off * 100).toFixed(1)} % ${Math.abs(off) <= TOLERANCE ? "ok" : "OFF"}`;
  console.log(
    `${name.padEnd(38)}${measured.toFixed(2).padStart(8)} ${unit.padEnd(6)}${target.padStart(12)}  ${verdict.padEnd(12)}${note}`,
  );
}
const wanted = (name: string) => reference?.export[name]?.value;
const runs = (name: string) => name.includes(only);

/** Standing start: times to each speed, m/s, and to a quarter mile. */
function sprint(car: CarSpec, speeds: number[]) {
  const sim = track(car);
  const { vehicle } = sim;
  vehicle.held = true;
  drive(sim, 1.2, (c) => {
    c.forward = 0.35;
  });
  vehicle.held = false;
  const start = vehicle.position.z;
  const times = speeds.map(() => NaN);
  // Magazines start the clock after the first foot.
  let from = NaN;
  let quarter = NaN;
  let trap = NaN;
  let along = 0;
  drive(sim, 40, (c, t) => {
    straight(sim, c);
    if (t === 0) c.forward = 0.9;
    squeeze(sim, c);
    along = start - vehicle.position.z;
    if (Number.isNaN(from)) {
      if (along < 0.3048) return false;
      from = t;
    }
    speeds.forEach((speed, i) => {
      if (Number.isNaN(times[i]!) && vehicle.speed >= speed) times[i] = t - from;
    });
    if (Number.isNaN(quarter) && along >= 402.336) {
      quarter = t - from;
      trap = vehicle.speed;
    }
    return !Number.isNaN(quarter) && !times.some(Number.isNaN);
  });
  sim.dispose();
  return { times, quarter, trap: trap * KMH };
}

function brake(car: CarSpec, from: number): number {
  const sim = track(car);
  const { vehicle } = sim;
  cruise(sim, from + 1);
  let start = NaN;
  drive(sim, 12, (c) => {
    straight(sim, c);
    c.forward = 0;
    c.back = 1;
    if (Number.isNaN(start) && vehicle.speed <= from) start = vehicle.position.z;
    return vehicle.speed < 0.1;
  });
  const distance = start - vehicle.position.z;
  sim.dispose();
  return distance;
}

/** Drives in circles of `radius` ever faster. Calls back once a second with the settled state. */
function circle(car: CarSpec, radius: number, each: (lateral: number, steer: number, roll: number) => void): number {
  const sim = track(car);
  const { vehicle } = sim;
  let most = 0;
  let mean = 0;
  let turned = 0;
  let speed = 5;
  let settled = 0;
  let pedal = 0;
  let heading = vehicle.heading;
  drive(sim, 150, (c, t) => {
    // The circle lies to the left, its centre at (-radius, 0).
    const dx = vehicle.position.x + radius;
    const dz = vehicle.position.z;
    const off = Math.hypot(dx, dz) - radius;
    const course = Math.atan2(-vehicle.velocity.x, -vehicle.velocity.z);
    const tangent = Math.atan2(-dz, dx);
    const wrong = Math.atan2(Math.sin(tangent - course), Math.cos(tangent - course));
    settled = clamp(settled + off * 0.004 * STEP * 10, -0.4, 0.5);
    c.steer = clamp(Math.atan(vehicle.size.wheelbase / radius) * 1.6 + settled + off * 0.12 + wrong * 1.4, -1, 1);
    speed += STEP * 0.16;
    pedal = clamp(pedal + (speed - vehicle.speed) * 0.6 * STEP, 0, 1);
    c.forward = clamp(pedal + (speed - vehicle.speed) * 0.5, 0, 1);
    const lateral = vehicle.velocity.x ** 2 + vehicle.velocity.z ** 2;
    mean += (lateral / radius / G - mean) * STEP * 0.7;
    turned += Math.abs(Math.atan2(Math.sin(vehicle.heading - heading), Math.cos(vehicle.heading - heading)));
    heading = vehicle.heading;
    if (Math.abs(off) < 0.8 && t > 6) {
      most = Math.max(most, mean);
      if (Math.round(t / STEP) % 120 === 0) each(mean, vehicle.steer * DEG, Math.asin(vehicle.right.y) * DEG);
    }
    return Math.abs(off) > 6 || Math.abs(vehicle.slide) > 0.6;
  });
  sim.dispose();
  return most;
}

/** The same car with the final drive of the 280 hp home-market version, and its power as the most it gives. */
function homeMarket(car: CarSpec): CarSpec {
  const { engine, gearbox } = car;
  const power = 280;
  const full = 1 + engine.boostGain * engine.maxBoost;
  // Finely enough for the curve of constant power.
  const torque = Array.from({ length: 72 }, (_, i): readonly [number, number] => {
    const rpm = i * 100;
    const after = Math.max(
      1,
      engine.torque.findIndex(([at]) => at >= rpm),
    );
    const [r0, t0] = engine.torque[after - 1]!;
    const [r1, t1] = engine.torque[after]!;
    const most = (power * 735.5) / (Math.max(1, rpm) * (Math.PI / 30)) / full;
    return [rpm, Math.min(most, t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0))];
  });
  return { ...car, engine: { ...engine, power, torque }, gearbox: { ...gearbox, finalDrive: 3.266 } };
}

console.log(`${mod?.name ?? which}: ${spec.size.mass} kg and a driver of 75, ${spec.engine.power} CV\n`);

if (runs("sprint")) {
  const { times, quarter, trap } = sprint(
    spec,
    [50, 100, 60 * MPH, 150, 200].map((v) => v / KMH),
  );
  report({ name: "0-50 km/h", measured: times[0]!, unit: "s" });
  report({ name: "0-100 km/h", measured: times[1]!, unit: "s", wanted: wanted("0_100_kmh_s") });
  report({ name: "0-60 mph", measured: times[2]!, unit: "s", wanted: wanted("0_60_mph_s") });
  report({ name: "0-150 km/h", measured: times[3]!, unit: "s" });
  report({ name: "0-200 km/h", measured: times[4]!, unit: "s" });
  report({ name: "Quarter mile", measured: quarter, unit: "s", wanted: reference?.export.quarter_mile?.s });
  report({ name: "Quarter mile, speed", measured: trap, unit: "km/h", wanted: reference?.export.quarter_mile?.kmh });
}
if (runs("top")) {
  const sim = track(spec);
  let top = 0;
  drive(sim, 75, (c) => {
    straight(sim, c);
    squeeze(sim, c);
    top = Math.max(top, sim.vehicle.speed);
  });
  report({ name: "Top speed", measured: top * KMH, unit: "km/h", wanted: wanted("top_speed_kmh") });
  sim.dispose();
}
if (runs("brake")) {
  report({
    name: "Braking 70-0 mph",
    measured: brake(spec, (70 * MPH) / KMH),
    unit: "m",
    wanted: wanted("brake_70_0_mph_m"),
  });
  report({
    name: "Braking 100-0 km/h",
    measured: brake(spec, 100 / KMH),
    unit: "m",
    wanted: reference?.japanese.brake_100_0_kmh_m,
  });
}
if (runs("skidpad")) {
  const steers: [number, number][] = [];
  const rolls: [number, number][] = [];
  const most = circle(spec, 45.72, (lateral, steer, roll) => {
    steers.push([lateral, steer]);
    rolls.push([lateral, roll]);
  });
  report({ name: "Skidpad, 300 ft", measured: most, unit: "g", wanted: wanted("skidpad_g") });
  const slope = (points: [number, number][], from: number, to: number) => {
    const used = points.filter(([g]) => g >= from && g <= to);
    const mx = used.reduce((sum, [g]) => sum + g, 0) / used.length;
    const my = used.reduce((sum, [, y]) => sum + y, 0) / used.length;
    return (
      used.reduce((sum, [g, y]) => sum + (g - mx) * (y - my), 0) / used.reduce((sum, [g]) => sum + (g - mx) ** 2, 0)
    );
  };
  report({
    name: "Understeer gradient, 0.2-0.6 g",
    measured: slope(steers, 0.2, 0.6),
    unit: "deg/g",
    note: "1-3 is usual for a sports car",
  });
  report({
    name: "Roll angle, 0.2-0.8 g",
    measured: slope(rolls, 0.2, 0.8),
    unit: "deg/g",
    note: "3-4 is usual for a sports car",
  });
}
if (reference && runs("japanese")) {
  const home = homeMarket(spec);
  const { times } = sprint(
    home,
    [60, 80, 100, 120].map((v) => v / KMH),
  );
  [60, 80, 100, 120].forEach((v, i) =>
    report({ name: `0-${v} km/h, 280 hp`, measured: times[i]!, unit: "s", wanted: reference.japanese[`0_${v}_kmh_s`] }),
  );
  for (const [range, gears] of Object.entries(reference.rolling)) {
    const [from, to] = range.split("_").map(Number) as [number, number];
    for (const [gear, time] of Object.entries(gears)) {
      const sim = track(home);
      cruise(sim, (from - 1) / KMH, Number(gear));
      let start = NaN;
      drive(sim, 25, (c, t) => {
        straight(sim, c);
        c.forward = 1;
        if (Number.isNaN(start) && sim.vehicle.speed >= from / KMH) start = t;
        if (sim.vehicle.speed < to / KMH) return false;
        report({ name: `${from}-${to} km/h in gear ${gear}, 280 hp`, measured: t - start, unit: "s", wanted: time });
        return true;
      });
      sim.dispose();
    }
  }
}
if (runs("step steer")) {
  for (const [kmh, gear, steer] of [
    [80, 4, 0.06],
    [120, 5, 0.038],
  ] as const) {
    const sim = track(spec);
    const { vehicle } = sim;
    cruise(sim, kmh / KMH, gear);
    const rates: number[] = [];
    drive(sim, 4, (c) => {
      c.steer = steer;
      c.forward = clamp(0.2 + (kmh / KMH - vehicle.speed) * 0.8, 0, 1);
      rates.push(vehicle.body.angvel().y);
    });
    const settled = rates.slice(-120).reduce((sum, r) => sum + r, 0) / 120;
    const reached = rates.findIndex((r) => r >= 0.9 * settled) * STEP;
    report({
      name: `Step steer ${kmh} km/h, yaw to 90 %`,
      measured: reached,
      unit: "s",
      note: `${((settled * kmh) / KMH / G).toFixed(2)} g; 0.15-0.3 is usual`,
    });
    report({
      name: `Step steer ${kmh} km/h, overshoot`,
      measured: (Math.max(...rates) / settled - 1) * 100,
      unit: "%",
      note: "grows with speed and understeer",
    });
    sim.dispose();
  }
}

/** Corners at `lateral` g on a radius of 60 m with the wheel held, then does something and watches. */
function upset(lateral: number, gear: number, seconds: number, act: Driver) {
  const sim = track(spec);
  const { vehicle } = sim;
  const radius = 60;
  const speed = Math.sqrt(lateral * G * radius);
  cruise(sim, speed, gear);
  let steer = 0;
  drive(sim, 6, (c) => {
    const rate = vehicle.body.angvel().y;
    steer = clamp(steer + (speed / radius - rate) * 0.5 * STEP, 0, 1);
    c.steer = steer;
    c.forward = clamp(0.25 + (speed - vehicle.speed) * 0.5, 0, 1);
  });
  const before = { rate: vehicle.body.angvel().y, slide: vehicle.slide * DEG };
  let tightest = before.rate;
  let widest = 0;
  drive(sim, seconds, (c, t) => {
    c.steer = steer;
    const done = act(c, t);
    if (t < 1.2) tightest = Math.max(tightest, vehicle.body.angvel().y);
    widest = Math.max(widest, Math.abs(vehicle.slide * DEG));
    return done;
  });
  const result = { before, tightest, widest, speed: vehicle.speed * KMH, slide: vehicle.slide * DEG };
  sim.dispose();
  return result;
}

if (runs("lift")) {
  for (const lateral of [0.5, 0.8]) {
    const { before, tightest, widest } = upset(lateral, 3, 2.5, (c) => {
      c.forward = 0;
    });
    report({
      name: `Lift-off at ${lateral} g, yaw rate`,
      measured: (tightest / before.rate - 1) * 100,
      unit: "%",
      note: `tightens its line; slides up to ${widest.toFixed(1)} deg`,
    });
  }
}
if (runs("power")) {
  let when = NaN;
  const { widest } = upset(0.6, 2, 3, (c, t) => {
    c.forward = 1;
    return widestReached(t);
  });
  function widestReached(t: number): boolean {
    when = t;
    return false;
  }
  report({
    name: "Power oversteer in 2nd from 0.6 g",
    measured: widest,
    unit: "deg",
    note: `wheel held still, full throttle for ${when.toFixed(1)} s`,
  });
}
if (runs("drift")) {
  const sim = track(spec);
  const { vehicle } = sim;
  cruise(sim, 60 / KMH, 2);
  // Unsettles the car with the throttle, then holds 25 degrees with wheel and pedal.
  let held = 0;
  let least = 90;
  let most = 0;
  drive(sim, 14, (c, t) => {
    const angle = -vehicle.slide * DEG;
    const rate = vehicle.body.angvel().y;
    if (t < 0.5) c.steer = 0.35;
    else {
      const turning = rate * DEG;
      // Points the wheels where the car goes, plus a correction for the angle and how fast it changes.
      c.steer = clamp((-angle * 0.95 + (25 - angle) * 0.9 - (turning - 28) * 0.35) / 32, -1, 1);
    }
    c.forward = t < 0.9 ? 1 : clamp(0.62 + (25 - angle) * 0.02 + (55 / KMH - vehicle.speed) * 0.05, 0.1, 1);
    if (t > 3 && angle > 12 && angle < 45) {
      held += STEP;
      least = Math.min(least, angle);
      most = Math.max(most, angle);
    }
    return Math.abs(angle) > 80;
  });
  report({
    name: "Drift held with the wheel",
    measured: held,
    unit: "s",
    note: `of 11; angle ${least.toFixed(0)}-${most.toFixed(0)} deg at ${(vehicle.speed * KMH).toFixed(0)} km/h`,
  });
  sim.dispose();
}

const compared = rows.filter((row) => row.wanted !== undefined);
const failed = compared.filter(({ measured, wanted: target }) => {
  const [low, high] = typeof target === "number" ? [target, target] : target!;
  return !(measured >= low * (1 - TOLERANCE) && measured <= high * (1 + TOLERANCE));
});
console.log(`\n${compared.length - failed.length} of ${compared.length} within ${TOLERANCE * 100} %`);
