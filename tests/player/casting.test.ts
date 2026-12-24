import { expect, test } from "bun:test";
import { PEOPLE } from "../../apps/web/src/entities/actors/character/people";
import { pickResident } from "../../apps/web/src/app/engine/player/casting";
import shops from "../../apps/web/src/app/engine/player/food-shops.json";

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
