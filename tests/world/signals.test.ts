import { expect, test } from "bun:test";
import { Amber, Green, Out, Red, type SignalSource } from "../../app/game/traffic/signals";
import { updateLamps } from "../../app/game/world/props/signals";

test("streamed signals default to red and follow street indices rather than draw order", () => {
  const state = Float32Array.of(0, 2, 0, 0, 0, 1);
  const cells = new Map([["1_2" as const, { state, count: 3 }]]);
  const source: SignalSource = {
    net: { signalsOf: new Map([["1_2", 1]]) },
    phases: Uint8Array.of(Red, Green, Amber, Red),
    fallen: new Map(),
  };
  updateLamps(cells, null, 0);
  expect([...state]).toEqual([2, 2, 2, 0, 2, 1]);
  expect(updateLamps(cells, source, 0)).toBe(true);
  expect([...state]).toEqual([2, 2, 4, 0, 3, 1]);
  expect(updateLamps(cells, source, 501)).toBe(false);
});

test("fallen signals stay off while their neighbours flash amber", () => {
  const state = Float32Array.of(0, 0, 0, 1);
  const cells = new Map([["1_2" as const, { state, count: 2 }]]);
  const source: SignalSource = {
    net: { signalsOf: new Map([["1_2", 0]]) },
    phases: Uint8Array.of(Out, Out),
    fallen: new Map([["1_2", new Set([0])]]),
  };
  updateLamps(cells, source, 500);
  expect([...state]).toEqual([-1, 0, 3, 1]);
  updateLamps(cells, source, 501);
  expect([...state]).toEqual([-1, 0, -1, 1]);
  updateLamps(cells, source, 1000);
  expect([...state]).toEqual([-1, 0, 3, 1]);
});
