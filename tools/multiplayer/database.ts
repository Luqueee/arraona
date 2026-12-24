import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { eq, sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import type { DriverSnapshot } from "../../app/game/multiplayer/profileProtocol";

const players = sqliteTable("players", {
  id: text().primaryKey(),
  name: text().notNull(),
  meters: real().notNull(),
  preferences: text({ mode: "json" }).$type<DriverSnapshot["preferences"]>(),
  legacy: text({ mode: "json" }).$type<DriverSnapshot["stats"]>(),
});
const results = sqliteTable("race_results", {
  player: text("player_id").notNull(),
  course: text().notNull(),
  place: integer().notNull(),
  time: integer("time_ms"),
});

export function openDrivers(path = process.env.ARRAONA_DB ?? "data/arraona.sqlite") {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=2000");
  db.transaction(() =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS players(id TEXT PRIMARY KEY, name TEXT NOT NULL, meters REAL NOT NULL DEFAULT 0, preferences TEXT, legacy TEXT);
    CREATE TABLE IF NOT EXISTS garage(player_id TEXT NOT NULL REFERENCES players(id), vehicle TEXT NOT NULL, PRIMARY KEY(player_id, vehicle));
    CREATE TABLE IF NOT EXISTS race_results(id INTEGER PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id), course TEXT NOT NULL,
      place INTEGER NOT NULL CHECK(place > 0), time_ms INTEGER CHECK(time_ms >= 0), created_at INTEGER NOT NULL DEFAULT (unixepoch()));
    CREATE INDEX IF NOT EXISTS race_course ON race_results(course, time_ms, player_id);
    CREATE INDEX IF NOT EXISTS race_player ON race_results(player_id, course, time_ms);
  `),
  )();
  const orm = drizzle(db);
  const add = db.query("INSERT OR IGNORE INTO garage VALUES (?, ?)");
  const remove = db.query("DELETE FROM garage WHERE player_id=? AND vehicle=?");
  const favorites = db.query<{ vehicle: string }, [string]>(
    "SELECT vehicle FROM garage WHERE player_id=? ORDER BY rowid",
  );
  const totals = db.query<
    { races: number; finishes: number; victories: number },
    [string]
  >(`SELECT count(*) races, count(time_ms) finishes,
    count(*) FILTER(WHERE place=1 AND time_ms IS NOT NULL) victories FROM race_results WHERE player_id=?`);
  const records = db.query<{ course: string; time: number }, [string]>(
    "SELECT course,min(time_ms) time FROM race_results WHERE player_id=? AND time_ms IS NOT NULL GROUP BY course",
  );
  const distance = db.query("UPDATE players SET meters=meters+? WHERE id=?");
  return {
    db,
    migrate: db.transaction((id: string, legacy?: DriverSnapshot["stats"], name?: string) => {
      const stats = legacy ?? { races: 0, finishes: 0, victories: 0, bestTimes: {}, favorites: [] };
      // Imported records are private, never a source for the public standings.
      const changed = orm
        .update(players)
        .set({ legacy: { ...stats, favorites: [] }, name })
        .where(sql`${players.id}=${id} AND ${players.legacy} IS NULL`)
        .returning({ id: players.id })
        .get();
      if (changed) for (const vehicle of stats.favorites) add.run(id, vehicle);
    }),
    snapshot(id: string): DriverSnapshot {
      const { name, legacy, preferences } = orm.select().from(players).where(eq(players.id, id)).get()!;
      const stats = totals.get(id)!;
      const bestTimes = { ...legacy?.bestTimes };
      for (const { course, time } of records.all(id)) bestTimes[course] = Math.min(bestTimes[course] ?? Infinity, time);
      return {
        name,
        preferences,
        stats: {
          races: stats.races + (legacy?.races ?? 0),
          finishes: stats.finishes + (legacy?.finishes ?? 0),
          victories: stats.victories + (legacy?.victories ?? 0),
          bestTimes,
          favorites: favorites.all(id).map((f) => f.vehicle),
        },
      };
    },
    favorite(id: string, vehicle: string, enabled: boolean) {
      if (!enabled) remove.run(id, vehicle);
      else if (favorites.all(id).length < 256) add.run(id, vehicle);
    },
    update(id: string, patch: Partial<Pick<DriverSnapshot, "preferences" | "name">>) {
      orm.update(players).set(patch).where(eq(players.id, id)).run();
    },
    record(player: string, course: string, place: number, time: number | null) {
      orm.insert(results).values({ player, course, place, time }).run();
    },
    distance(id: string, meters: number) {
      distance.run(meters, id);
    },
  };
}
