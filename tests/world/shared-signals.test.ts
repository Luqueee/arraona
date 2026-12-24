import { expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { Street } from "../../packages/simulation/src/damage/street-damage";
import { PROP_KINDS } from "../../packages/simulation/src/collisions/cell-physics";
import { receive } from "../../packages/simulation/src/multiplayer/world-sync";
import type { StaticWorld } from "../../packages/simulation/src/collisions";

await RAPIER.init();

test("restores a previously damaged signal before its cell is rendered", () => {
  receive("damage", { cell: "123_456", prop: 0, stage: 2, x: 0, z: 0, dx: 0, dz: 1 });
  const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const ground = { setGone() {} } as unknown as StaticWorld;
  const street = new Street(RAPIER, physics, ground, () => 0);
  try {
    street.addCell("123_456", 0, 0, {
      kinds: new Uint8Array([PROP_KINDS.indexOf("signal")]),
      places: new Float32Array(6),
      variants: new Uint8Array([7]),
    });
    const signals: unknown[] = [];
    street.effects = { emit() {}, sound() {}, advance() {}, signal: (cell, index) => signals.push([cell, index]) };
    street.syncSignals();
    expect(signals).toEqual([["123_456", 7]]);
  } finally {
    street.dispose();
    physics.free();
  }
});
