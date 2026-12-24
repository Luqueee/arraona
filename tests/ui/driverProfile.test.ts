import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { openDrivers } from "../../tools/multiplayer/database";
import { createSessions } from "../../tools/multiplayer/sessions";

test("private migration is idempotent and survives a restart without creating public results", () => {
  const dir = mkdtempSync(`${tmpdir()}/arraona-`);
  const path = `${dir}/test.sqlite`;
  let store = openDrivers(path);
  try {
    const { id, token } = createSessions(store.db).resume(null);
    store.migrate(
      id,
      { races: 2, finishes: 1, victories: 1, bestTimes: { Centro: 45000 }, favorites: ["car:vallesa"] },
      "Arnau",
    );
    store.migrate(id, undefined, "Otra persona");
    expect(store.db.query("SELECT * FROM race_results").all()).toEqual([]);
    store.favorite(id, "mod:vallesa", true);
    store.favorite(id, "car:vallesa", false);
    store.update(id, { preferences: { personId: "salma", carId: "garbi", modId: null, paints: { garbi: "#123456" } } });
    store.db.close();
    store = openDrivers(path);
    expect(createSessions(store.db).resume(token).id).toBe(id);
    expect(store.snapshot(id)).toEqual({
      name: "Arnau",
      preferences: { personId: "salma", carId: "garbi", modId: null, paints: { garbi: "#123456" } },
      stats: { races: 2, finishes: 1, victories: 1, bestTimes: { Centro: 45000 }, favorites: ["mod:vallesa"] },
    });
  } finally {
    store.db.close();
    rmSync(dir, { recursive: true });
  }
});

test("DNF cannot win, best times are per course and per driver", () => {
  const store = openDrivers(":memory:");
  const sessions = createSessions(store.db);
  const { id } = sessions.resume(null);
  store.record(id, "Centro", 1, null);
  store.record(id, "Centro", 2, 62000);
  store.record(id, "Centro", 1, 65000);
  store.record(id, "Norte", 1, 90000);
  store.record(sessions.resume(null).id, "Centro", 1, 10000);
  expect(store.snapshot(id).stats).toEqual({
    races: 4,
    finishes: 3,
    victories: 2,
    bestTimes: { Centro: 62000, Norte: 90000 },
    favorites: [],
  });
  store.db.close();
});
