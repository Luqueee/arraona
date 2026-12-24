import { expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { StaticWorld } from "../src/collisions/static-world";
import { PLACE_SIZE, PROP_KINDS } from "../src/collisions/cell-physics";
import { Street, type StreetView } from "../src/damage/street-damage";

await RAPIER.init();

const vehicle = {
  body: "player",
  index: 0,
  heading: 0,
  halfWidth: 0.9,
  halfLength: 1.5,
  mass: 1200,
  inertia: 1800,
} as const;

test("terrace impacts keep their prop index and only covered variants release a parasol", () => {
  for (const variant of [0, 1, 2, 3, 4]) {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const ground = new StaticWorld(RAPIER, world, ["0_0"]);
    const street = new Street(RAPIER, world, ground, () => 0);
    const pieces: { model: string; prop: number }[] = [];
    const hidden: number[] = [];
    const view: StreetView = {
      hide: (_cell, prop, value) => {
        if (value) hidden.push(prop);
      },
      hidePanes: () => {},
      setDark: () => {},
      lean: () => {},
      showWhole: () => {},
      showPiece: (_slot, model, _cell, prop) => pieces.push({ model, prop }),
      move: () => {},
      clear: () => {},
    };
    street.view = view;
    const places = new Float32Array(2 * PLACE_SIZE);
    places[2] = 100;
    street.addCell("0_0", 0, 0, {
      kinds: new Uint8Array([PROP_KINDS.indexOf("manhole"), PROP_KINDS.indexOf("terrace_set")]),
      variants: new Uint8Array([0, variant]),
      places,
    });
    const car = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0, 2).setLinvel(0, 0, -5));
    try {
      street.strike({ ...vehicle, rigid: car }, 1 / 60);
      expect(hidden).toEqual([1]);
      expect(pieces.map(({ model }) => model).sort()).toEqual(
        [...Array(4).fill("terrace_chair"), ...(variant === 4 ? [] : ["terrace_parasol"]), "terrace_table"].sort(),
      );
      expect(pieces.every(({ prop }) => prop === 1)).toBe(true);
    } finally {
      street.dispose();
      world.free();
    }
  }
});
