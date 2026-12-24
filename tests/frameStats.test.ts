import { expect, test } from "bun:test";
import { distribution, FrameWindow } from "../app/game/frameStats";

test("nearest ranks include the slow tail without inventing empty samples", () => {
  expect(distribution([])).toEqual({ samples: 0, p50: null, p95: null, p99: null });
  expect(distribution(Array.from({ length: 100 }, (_, i) => 100 - i))).toEqual({
    samples: 100,
    p50: 50,
    p95: 95,
    p99: 99,
  });
});

test("the first timestamp and exactly one 60 Hz interval are not slow frames", () => {
  const frames = new FrameWindow();
  frames.push(0);
  frames.push(1000 / 60);
  frames.push(50);
  expect(frames.finish().overBudgetRatio).toBe(0.5);
  const next = new FrameWindow();
  next.push(5000);
  next.push(5010);
  expect(next.finish()).toEqual({ intervals: { samples: 1, p50: 10, p95: 10, p99: 10 }, overBudgetRatio: 0 });
});
