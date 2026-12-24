import type { Room } from "@colyseus/core";
import type { Database } from "bun:sqlite";
import {
  rankingCourse,
  rankingPlayer,
  type PublicProfile,
  type RankingBoard,
} from "../../app/game/multiplayer/rankingProtocol";

/** Only server-recorded race results are included; local profiles are never consulted. */
export function registerRanking(room: Room, db: Database, playerId: (sessionId: string) => string | undefined): void {
  room.onMessage("ranking:board", (client, raw: unknown) => {
    const parsed = rankingCourse.safeParse(raw);
    if (raw !== null && !parsed.success) return;
    const courses = db
      .query("SELECT DISTINCT course FROM race_results WHERE time_ms IS NOT NULL ORDER BY course")
      .all() as { course: string }[];
    const names = courses.map((row) => row.course);
    const course = parsed.success && names.includes(parsed.data) ? parsed.data : (names[0] ?? null);
    const rows =
      course === null
        ? []
        : (db
            .query(`SELECT p.id, p.name, MIN(r.time_ms) AS time,
      SUM(CASE WHEN r.place = 1 THEN 1 ELSE 0 END) AS wins
      FROM race_results r JOIN players p ON p.id = r.player_id
      WHERE r.course = ? AND r.time_ms IS NOT NULL GROUP BY p.id, p.name
      ORDER BY time, p.name, p.id LIMIT 50`)
            .all(course) as RankingBoard["rows"]);
    client.send("ranking:board", { courses: names, course, rows } satisfies RankingBoard);
  });
  room.onMessage("ranking:profile", (client, raw: unknown) => {
    const parsed = rankingPlayer.safeParse(raw);
    if (!parsed.success) return;
    const id = parsed.data.kind === "session" ? playerId(parsed.data.id) : parsed.data.id;
    if (!id) {
      client.send("ranking:profile", null);
      return;
    }
    const player = db.query("SELECT id, name, meters FROM players WHERE id = ?").get(id) as {
      id: string;
      name: string;
      meters: number;
    } | null;
    if (!player) {
      client.send("ranking:profile", null);
      return;
    }
    const stats = db
      .query(`SELECT COUNT(*) AS races, COUNT(time_ms) AS finishes,
      SUM(CASE WHEN place = 1 AND time_ms IS NOT NULL THEN 1 ELSE 0 END) AS wins
      FROM race_results WHERE player_id = ?`)
      .get(id) as { races: number; finishes: number; wins: number | null };
    const times = db
      .query(`SELECT course, MIN(time_ms) AS time FROM race_results
      WHERE player_id = ? AND time_ms IS NOT NULL GROUP BY course ORDER BY course`)
      .all(id) as PublicProfile["times"];
    client.send("ranking:profile", { ...player, ...stats, wins: stats.wins ?? 0, times } satisfies PublicProfile);
  });
}
