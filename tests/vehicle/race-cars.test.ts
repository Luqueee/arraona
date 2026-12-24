import { describe, expect, test } from "bun:test";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Box3, Mesh, MeshStandardMaterial, Vector3 } from "three";
import { wheelFit } from "@arraona/engine";
import type { CarMod } from "@arraona/shared";
import { specOf } from "@arraona/vehicles";

const cars: CarMod[] = await Bun.file("public/race-cars/cars.json").json();

test("full-boost torque curves deliver their advertised metric power", () => {
  for (const car of cars) {
    const { engine } = specOf(car.base, car);
    const boost = engine.turbos.reduce((sum, turbo) => sum + turbo.pressure, 0);
    const gain = 1 + engine.boostGain * boost;
    let peakPower = 0;
    for (let i = 1; i < engine.torque.length; i++) {
      const [low, start] = engine.torque[i - 1]!;
      const [high, end] = engine.torque[i]!;
      for (let rpm = Math.max(low, engine.idle); rpm <= Math.min(high, engine.redline); rpm += 10) {
        const torque = start + ((end - start) * (rpm - low)) / (high - low);
        peakPower = Math.max(peakPower, (torque * gain * rpm * (2 * Math.PI)) / (60 * 735.49875));
      }
    }
    expect(Math.abs(peakPower / engine.power - 1), car.id).toBeLessThan(0.03);
  }
});

describe("included sports and competition cars", () => {
  test("the selector resolves each model to its own credited asset", () => {
    expect(new Set(cars.map((car) => car.id)).size).toBe(cars.length);
    expect(new Set(cars.map((car) => car.model)).size).toBe(cars.length);
    for (const car of cars) {
      expect(car.credit.url).toMatch(/^https:\/\//);
      expect(car.credit.author.trim()).toBeTruthy();
      expect(car.credit.license.trim()).toBeTruthy();
      expect(car.credit.changes.trim()).toBeTruthy();
    }
  });

  test("the AMG GT3 retains rear drive, six gears and downforce on both axles", () => {
    const amg = cars.find((car) => car.id === "mercedes-amg-gt3")!;
    const spec = specOf(amg.base, amg);
    expect(spec.frontDrive).toBe(0);
    expect(spec.engine.power).toBeGreaterThan(500);
    expect(spec.size.mass).toBeLessThan(1400);
    expect(spec.liftArea[0]).toBeLessThan(0);
    expect(spec.liftArea[1]).toBeLessThan(0);
    expect(spec.gearbox.gears).toHaveLength(6);
  });

  for (const car of cars)
    test(`${car.name} supplies the rig and wheel positions`, async () => {
      const data = await Bun.file(`public${car.model}`).arrayBuffer();
      const { scene } = await new GLTFLoader().parseAsync(data, "");
      for (const name of [
        "body",
        "glass",
        "shadow",
        "interior",
        "driver_eye",
        "driver_hip",
        "steering_wheel",
        "distant",
        "distant_wheel",
      ]) {
        expect(scene.getObjectByName(name)).toBeDefined();
      }
      // A missing attribute silently replaces the whole GT with its base car in ModBoundary.
      scene.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        expect(node.geometry.index).toBeTruthy();
        for (const attr of ["normal", "uv"]) {
          expect(node.geometry.getAttribute(attr)?.count).toBe(node.geometry.getAttribute("position").count);
        }
      });
      let paint = false;
      scene.getObjectByName("body")!.traverse((node) => {
        if (node instanceof Mesh && node.material instanceof MeshStandardMaterial && node.material.name === "paint")
          paint = true;
      });
      expect(paint).toBe(true);
      const { track, wheelbase, wheelRadius } = car.size;
      for (const name of ["wheel_FR", "distant_wheel"]) {
        const node = scene.getObjectByName(name)!;
        const bounds = new Box3().setFromObject(node, true).translate(node.position.clone().negate());
        const fit = wheelFit(bounds, wheelRadius);
        const support = new Float64Array(24);
        const point = new Vector3();
        node.traverse((mesh) => {
          if (!(mesh instanceof Mesh)) return;
          const vertices = mesh.geometry.getAttribute("position");
          for (let i = 0; i < vertices.count; i++) {
            point.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld).sub(node.position).applyMatrix4(fit);
            for (let j = 0; j < support.length; j++) {
              const angle = (j * Math.PI) / 12;
              support[j] = Math.max(support[j]!, point.y * Math.cos(angle) + point.z * Math.sin(angle));
            }
          }
        });
        // One revolution must keep the tread on the road, including between the cardinal axes.
        for (const radius of support) expect(Math.abs(radius - wheelRadius)).toBeLessThan(0.009);
      }
      for (const corner of ["FL", "FR", "RL", "RR"]) {
        const wheel = scene.getObjectByName(`wheel_${corner}`)!;
        expect(wheel.position.x).toBeCloseTo((corner[1] === "L" ? -track : track) / 2, 4);
        expect(wheel.position.y).toBeCloseTo(wheelRadius, 4);
        expect(wheel.position.z).toBeCloseTo((corner[0] === "F" ? -wheelbase : wheelbase) / 2, 4);
      }
      expect(await Bun.file(`public${car.picture}`).exists()).toBe(true);
    });
});
