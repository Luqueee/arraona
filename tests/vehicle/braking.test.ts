import { expect, test } from "bun:test";
import { idleControls, STEP } from "@arraona/simulation";
import { specOf } from "@arraona/vehicles";
import { track } from "./track";

for (const keys of [false, true]) {
  test(`automatic holds second under braking then reduces to first (${keys ? "keyboard" : "trigger"})`, () => {
    const spec = specOf("vallesa", null);
    const sim = track(spec);
    const { vehicle } = sim;
    const box = vehicle.drivetrain;
    try {
      box.manual = true;
      box.gear = 2;
      vehicle.body.setLinvel({ x: 0, y: 0, z: -18 }, true);
      for (const wheel of vehicle.wheels) wheel.omega = 18 / spec.tyres.radius[wheel.front ? 0 : 1];
      const controls = { ...idleControls, keys, forward: 0.2, back: 0 };
      for (let t = 0; t < 1; t += STEP) sim.step(controls);
      expect(box.rpm).toBeGreaterThan(2500);
      expect(box.gear).toBe(2);
      box.manual = false;
      controls.forward = 0;
      controls.back = keys ? 1 : 0.35;
      for (let t = 0; t < 10 && vehicle.speed > 0.5; t += STEP) {
        const previous = box.gear;
        sim.step(controls);
        expect(box.gear).toBeLessThanOrEqual(previous);
      }
      expect(box.gear).toBe(1);
      expect(vehicle.speed).toBeLessThanOrEqual(0.5);
    } finally {
      sim.dispose();
    }
  });
}
