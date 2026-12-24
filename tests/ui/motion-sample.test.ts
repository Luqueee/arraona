import { expect, test } from "bun:test";
import { INTERVAL } from "@arraona/protocol";
import { Quaternion, Vector3 } from "three";
import { advanceMotion, type MotionSample } from "../../apps/web/src/app/engine/motion-sample";

function pose(x: number, rotation = 0, wheel = 0): number[] {
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rotation);
  return [x, 0, 0, q.x, q.y, q.z, q.w, 0, 0, 0, ...Array(12).fill(wheel)];
}

function sample(): MotionSample {
  return { before: pose(0), after: pose(1), received: 0, duration: INTERVAL, jitter: 0 };
}

test("adapts to jitter within a bounded delay and recovers on steady packets", () => {
  const motion = sample();
  advanceMotion(motion, pose(2), INTERVAL / 2);
  expect(motion.duration).toBeGreaterThan(INTERVAL);
  let now = INTERVAL / 2;
  for (let i = 0; i < 20; i++) {
    now += i % 2 ? INTERVAL * 2 : 1;
    advanceMotion(motion, pose(2 + i * 0.1), now);
    expect(motion.duration).toBeLessThanOrEqual(250);
  }
  const jitter = motion.jitter;
  for (let i = 0; i < 30; i++) {
    now += INTERVAL;
    advanceMotion(motion, pose(4 + i * 0.1), now);
  }
  expect(motion.jitter).toBeLessThan(jitter / 100);
});

test("interpolates reduced-rate motion over its observed cadence", () => {
  const motion = sample();
  advanceMotion(motion, pose(2), 200);
  expect(motion.duration).toBeGreaterThanOrEqual(200);
  expect(motion.duration).toBeLessThanOrEqual(250);
});

test("early packets preserve the rendered position, wheel values and quaternion", () => {
  const motion = sample();
  motion.after = pose(2, Math.PI, 4);
  motion.duration = INTERVAL * 2;
  const expected = new Quaternion()
    .fromArray(motion.before, 3)
    .slerp(new Quaternion().fromArray(motion.after, 3), 0.25);
  advanceMotion(motion, pose(3), INTERVAL / 2);
  expect(motion.before[0]).toBeCloseTo(0.5);
  expect(motion.before[10]).toBeCloseTo(1);
  expect(Math.abs(new Quaternion().fromArray(motion.before, 3).dot(expected))).toBeCloseTo(1);
});

test("teleports and stalled connections snap and reset the delay", () => {
  for (const [next, now] of [
    [pose(20, 1, 3), INTERVAL],
    [pose(2, 1, 3), 301],
  ] as const) {
    const motion = sample();
    motion.duration = INTERVAL * 2;
    motion.jitter = INTERVAL;
    advanceMotion(motion, next, now);
    expect(motion.before).toEqual(next);
    expect(motion.after).toBe(next);
    expect(motion.duration).toBe(INTERVAL);
    expect(motion.jitter).toBe(0);
  }
});
