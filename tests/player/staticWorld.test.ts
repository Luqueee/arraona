import { expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import type { CellPhysics, Tile } from "../../app/game/player/physics/cellPhysics";
import { StaticWorld } from "../../app/game/player/physics/staticWorld";
import { packStreets } from "../../app/game/player/streetIndex";

await RAPIER.init();

test("nearby colliders return after a tile and its cell are unloaded", () => {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    const staticWorld = new StaticWorld(RAPIER, world, ["0_0"]);
    const tiles: Tile[] = Array.from({ length: 256 }, (_, i) => {
      const x = (i % 16) * 62.5 - 500;
      const z = Math.floor(i / 16) * 62.5 - 500;
      return { bounds: [x, x + 62.5, z, z + 62.5], ground: null, walls: null, shapes: new Float32Array() };
    });
    tiles[136]!.ground = {
      positions: new Float32Array([0, 0, 0, 62.5, 0, 0, 0, 0, 62.5]),
      indices: new Uint32Array([0, 2, 1]),
    };
    const physics: CellPhysics = {
      tiles,
      parked: [],
      start: null,
      lowest: 0,
      streets: packStreets([]),
      surfaces: new Uint8Array(),
      props: { kinds: new Uint8Array(), places: new Float32Array(), variants: new Uint8Array() },
    };
    const cell = { id: "0_0" as const, x: 0, z: 0, physics };
    const boundaryCount = world.colliders.len();
    staticWorld.add(cell);
    expect(staticWorld.ensure(1, 1)).toBe(true);
    expect(world.colliders.len()).toBe(boundaryCount + 1);
    for (let i = 0; i < 20; i++) staticWorld.follow(400, 400, 0, 0);
    expect(world.colliders.len()).toBe(boundaryCount);
    expect(staticWorld.ensure(1, 1)).toBe(true);
    expect(world.colliders.len()).toBe(boundaryCount + 1);
    staticWorld.remove("0_0");
    for (let i = 0; i < 20; i++) staticWorld.follow(400, 400, 0, 0);
    expect(world.colliders.len()).toBe(boundaryCount);
    staticWorld.add(cell);
    expect(staticWorld.ensure(1, 1)).toBe(true);
    expect(world.colliders.len()).toBe(boundaryCount + 1);
  } finally {
    world.free();
  }
});
