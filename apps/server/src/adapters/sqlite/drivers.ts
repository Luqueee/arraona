import { createSessions } from "@arraona/database";
import type { Database } from "bun:sqlite";
import type { PublicProfile, RankingBoard } from "@arraona/protocol";
import type { Drivers, Ranking } from "../../ports/drivers";

export function createSqliteDrivers(
  store: Pick<Drivers, "migrate" | "snapshot" | "favorite" | "update" | "record"> & {
    db: Database;
    distance(id: string, meters: number): void;
  },
): Drivers {
  const sessions = createSessions(store.db);
  const addDistances = store.db.transaction((distances: ReadonlyMap<string, number>) => {
    for (const [id, meters] of distances) store.distance(id, meters);
  });
  return {
    resume: sessions.resume,
    migrate: store.migrate,
    snapshot: store.snapshot,
    favorite: store.favorite,
    update: store.update,
    record: store.record,
    addDistances,
  };
}

export function createSqliteRanking(db: Database): Ranking {
  return {
    courses() {
      return (
        db.query("SELECT DISTINCT course FROM race_results WHERE time_ms IS NOT NULL ORDER BY course").all() as {
          course: string;
        }[]
      ).map((row) => row.course);
    },
    board(course) {
      return db
        .query(`SELECT p.id, p.name, MIN(r.time_ms) AS time,
        SUM(CASE WHEN r.place = 1 THEN 1 ELSE 0 END) AS wins
        FROM race_results r JOIN players p ON p.id = r.player_id
        WHERE r.course = ? AND r.time_ms IS NOT NULL GROUP BY p.id, p.name
        ORDER BY time, p.name, p.id LIMIT 50`)
        .all(course) as RankingBoard["rows"];
    },
    profile(id) {
      const player = db.query("SELECT id, name, meters FROM players WHERE id = ?").get(id) as {
        id: string;
        name: string;
        meters: number;
      } | null;
      if (!player) return null;
      const stats = db
        .query(`SELECT COUNT(*) AS races, COUNT(time_ms) AS finishes,
        SUM(CASE WHEN place = 1 AND time_ms IS NOT NULL THEN 1 ELSE 0 END) AS wins
        FROM race_results WHERE player_id = ?`)
        .get(id) as { races: number; finishes: number; wins: number | null };
      const times = db
        .query(`SELECT course, MIN(time_ms) AS time FROM race_results
        WHERE player_id = ? AND time_ms IS NOT NULL GROUP BY course ORDER BY course`)
        .all(id) as PublicProfile["times"];
      return { ...player, ...stats, wins: stats.wins ?? 0, times };
    },
  };
}
