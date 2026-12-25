import { expect, test } from "bun:test";
import { Drivetrain, Tyre, tyreSpec, specOf } from "@arraona/vehicles";

test("braking blocks automatic upshifts but still allows downshifts and reacceleration", () => {
  const { engine, gearbox } = specOf("vallesa", null);
  const drive = new Drivetrain(engine, gearbox);
  drive.start();
  drive.gear = 2;
  const speed = (rpm: number) => (rpm * Math.PI) / (30 * gearbox.finalDrive * gearbox.gears[1]!);
  for (let i = 0; i < 240; i++) {
    const wheels = speed(4000 - i * 5);
    drive.control(1 / 120, 0, wheels, wheels, 0, "braking", false, 1);
    expect(drive.gear).toBe(2);
  }
  drive.control(1 / 120, 0, speed(800), speed(800), 0, "braking", false, 1);
  expect(drive.gear).toBe(1);
  const fast = ((gearbox.upshift + 100) * Math.PI) / (30 * gearbox.finalDrive * gearbox.gears[0]!);
  for (let i = 0; i < 120; i++) drive.control(1 / 120, 1, fast, fast, 0, "rolling", false, 1);
  expect(drive.gear).toBe(2);
});

test("Tyre forces oppose lateral slip and change sign under braking", () => {
  const tyre = new Tyre(tyreSpec(specOf("vallesa", null), 1));
  tyre.update(1 / 60, 3500, 1, 0.8, 14, 10, 2);
  expect(tyre.along).toBeGreaterThan(0);
  expect(tyre.across).toBeLessThan(0);
  tyre.reset();
  tyre.update(1 / 60, 3500, 1, 0.8, 6, 10, 0);
  expect(tyre.along).toBeLessThan(0);
  expect(tyre.across).toBeCloseTo(0);
});
