import { expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { PEOPLE } from "../../app/game/character/people";
import { pickResident } from "../../app/game/player/physics/casting";
import shops from "../../app/game/player/food-shops.json";
import { Fall, type Bystander } from "../../app/game/player/physics/pedestrianImpact";

await RAPIER.init();
const pedestrian = (): Bystander => ({ position: [0, 0, -2.05], heading: 0, visible: true, speed: 1.2, gait: "walk" });

test("A frontal hit moves and tips the pedestrian; the pavement stops the fall and the body is released", () => {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    world.createCollider(RAPIER.ColliderDesc.cuboid(30, 0.1, 30).setTranslation(0, -0.1, 0));
    const p = pedestrian();
    const fall = new Fall(p);
    fall.check(world, 0, 0.4, 0, 0, 1.8, 4, 0, -8);
    expect(fall.active).toBe(true);
    let tipped = false;
    for (let i = 0; i < 360; i++) {
      world.step();
      fall.update(world, 1 / 60, () => 0);
      if (p.tumble && Math.abs(p.tumble[0]) > 0.5) tipped = true;
    }
    expect(tipped).toBe(true);
    expect(p.position[2]).toBeLessThan(-2.5);
    expect(p.position[1]).toBeCloseTo(0);
    expect(fall.active).toBe(false);
    expect(world.bodies.len()).toBe(0);
  } finally {
    world.free();
  }
});

test("Stationary, departing, adjacent and overpass cars miss; reversing and cross traffic hit", () => {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    const p = pedestrian();
    const fall = new Fall(p);
    for (const [x, y, vz] of [
      [0, 0, 0],
      [0, 0, 2],
      [1.4, 0, -10],
      [0, 5, -12],
    ] as const) {
      fall.check(world, x, y, 0, 0, 1.8, 4, 0, vz);
      expect(fall.active).toBe(false);
    }
    fall.check(world, 0, 0, -4.1, 0, 1.8, 4, 0, 3);
    expect(fall.active).toBe(true);
    fall.clear(world);
    fall.traffic(world, [
      {
        active: true,
        x: 1.8,
        y: 0.4,
        z: -2.05,
        heading: Math.PI / 2,
        speed: 6,
        pitch: 0,
        spin: 0,
        steer: 0,
        braking: false,
        indicator: 0,
        hazards: false,
        broken: false,
        serial: 1,
        paint: "red",
      },
    ]);
    expect(fall.active).toBe(true);
    fall.clear(world);
    expect(world.bodies.len()).toBe(0);
  } finally {
    world.free();
  }
});

test("Every resident has a chance, with local weighting, no duplicate and no double of the player", () => {
  const cast = PEOPLE.map(({ id }) => ({ id, visible: false }));
  function sample(x: number, z: number) {
    const count: Record<string, number> = {};
    for (let i = 0; i < 420; i++) {
      const p = pickResident(cast, "", x, z, (i + 0.5) / 420)!;
      count[p.id] = (count[p.id] ?? 0) + 1;
    }
    expect(Object.keys(count).length).toBe(cast.length);
    return count;
  }
  const town = sample(2800, 2000);
  expect(town.pau!).toBeGreaterThan(town.karim!);
  expect(sample(1500, -104).salma!).toBeGreaterThan(town.salma!);
  expect(sample(shops[0]![0]!, shops[0]![1]!).priya!).toBeGreaterThan(town.priya!);
  cast[1]!.visible = true;
  expect(pickResident(cast, cast[0]!.id, 0, 0, 0)?.id).toBe(cast[2]!.id);
});
