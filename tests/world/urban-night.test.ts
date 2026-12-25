import { describe, expect, test } from "bun:test";
import { nightFromSunY, urbanNight } from "../../apps/web/src/app/engine/env/night";

describe("urban night lighting", () => {
  test("keeps day and midnight at their endpoints with a gradual twilight", () => {
    expect(urbanNight(12)).toBe(0);
    expect(urbanNight(0)).toBe(1);
    expect(urbanNight(20)).toBeGreaterThan(0);
    expect(urbanNight(20)).toBeLessThan(1);
    expect(nightFromSunY(-0.16)).toBe(1);
    expect(nightFromSunY(0.12)).toBe(0);
  });

  test("follows solar elevation in either direction and recovers after a time jump", () => {
    const evening = [19, 19.5, 20, 20.5, 21].map(urbanNight);
    for (let i = 1; i < evening.length; i++) expect(evening[i]!).toBeGreaterThanOrEqual(evening[i - 1]!);
    const morning = [3, 3.5, 4, 4.5, 5].map(urbanNight);
    for (let i = 1; i < morning.length; i++) expect(morning[i]!).toBeLessThanOrEqual(morning[i - 1]!);
    expect(urbanNight(24 - 20)).toBeCloseTo(evening[2]!, 12);
    urbanNight(0);
    expect(urbanNight(20)).toBe(evening[2]!);
    expect(urbanNight(12)).toBe(0);
  });
});
