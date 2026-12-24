import { describe, expect, test } from "bun:test";
import { compareStandings } from "../../apps/server/src/domain/competition";
import { challengeWinner, movementDistance, withinRange } from "../../apps/server/src/domain/social";

describe("competition standings", () => {
  test("ranks active drivers by progress, finish time and proximity before retired drivers", () => {
    const rows = [
      { id: "retired", retired: true, next: 9, time: null, distance: 0 },
      { id: "far", retired: false, next: 1, time: null, distance: 20 },
      { id: "slow", retired: false, next: 2, time: 2000, distance: 0 },
      { id: "near", retired: false, next: 1, time: null, distance: 5 },
      { id: "fast", retired: false, next: 2, time: 1000, distance: 0 },
    ];
    expect(rows.sort(compareStandings).map((row) => row.id)).toEqual(["fast", "slow", "near", "far", "retired"]);
  });
});

describe("social rules", () => {
  test("declares the greater distance the winner and ties a draw", () => {
    expect(challengeWinner(["a", "b"], [12, 20])).toBe("b");
    expect(challengeWinner(["a", "b"], [20, 12])).toBe("a");
    expect(challengeWinner(["a", "b"], [20, 20])).toBeNull();
  });

  test("measures movement and walking proximity on the horizontal plane", () => {
    expect(movementDistance([1, 2], 4, 6)).toBe(5);
    expect(withinRange([0, 0, 0], [3, 100, 4], 5)).toBe(true);
    expect(withinRange([0, 0, 0], [3, 0, 4.1], 5)).toBe(false);
  });
});
