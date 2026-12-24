import { describe, expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { motion, type Correction, type Motion } from "@arraona/protocol";
import { Authority } from "../../apps/server/src/adapters/rapier/authority";
import { canRelocate } from "../../apps/server/src/domain/spawn";

await RAPIER.init();

function proposal(x: number, speed = 0): Motion {
  return motion.parse(["vallesa", null, "#ffffff", [x, 0, 0, 0, 0, 0, 1, speed, 0, 0, ...Array(12).fill(0)]]);
}

function advance(authority: Authority) {
  let result: Motion | undefined;
  let correction: Correction | undefined;
  authority.step((_id, value, fix) => {
    result = value;
    correction = fix;
  });
  return { motion: result!, correction };
}

describe("server movement authority", () => {
  test("rejects teleport and implausible acceleration and preserves correction until publication", () => {
    const authority = new Authority();
    try {
      authority.submit("a", proposal(0), 0);
      advance(authority);
      authority.submit("a", proposal(100), 50);
      authority.submit("a", proposal(0.1), 51);
      const afterTeleport = advance(authority);
      expect(afterTeleport.motion[3][0]).toBeLessThan(1);
      expect(afterTeleport.correction).toBeDefined();
      authority.submit("a", proposal(0.1, 120), 100);
      expect(advance(authority).correction).toBeDefined();
    } finally {
      authority.dispose();
    }
  });

  test("permits gradual movement and denies relocation while the hull is moving", () => {
    const authority = new Authority();
    try {
      authority.submit("a", proposal(0), 0);
      advance(authority);
      authority.submit("a", proposal(0.5, 10), 50);
      expect(advance(authority).motion[3][0]).toBeGreaterThan(0.4);
      expect(authority.canRelocate("a")).toBe(false);
      authority.submit("a", proposal(0.5), 100);
      advance(authority);
      expect(authority.canRelocate("a")).toBe(true);
    } finally {
      authority.dispose();
    }
  });

  test("requires both published and requested speed to be stationary for relocation", () => {
    const driver = { x: 0, z: 0, motion: proposal(0, 20) };
    expect(canRelocate(driver, 0)).toBe(false);
    driver.motion = proposal(0);
    expect(canRelocate(driver, 20)).toBe(false);
    expect(canRelocate(driver, 0)).toBe(true);
  });
});
