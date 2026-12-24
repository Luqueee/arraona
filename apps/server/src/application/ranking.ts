import type { Room } from "../ports/room";
import type { Ranking } from "../ports/drivers";
import { rankingCourse, rankingPlayer, type RankingBoard } from "@arraona/protocol";

/** Only server-recorded race results are included; local profiles are never consulted. */
export function registerRanking(
  room: Room,
  ranking: Ranking,
  playerId: (sessionId: string) => string | undefined,
): void {
  room.onMessage("ranking:board", (client, raw: unknown) => {
    const parsed = rankingCourse.safeParse(raw);
    if (raw !== null && !parsed.success) return;
    const courses = ranking.courses();
    const course = parsed.success && courses.includes(parsed.data) ? parsed.data : (courses[0] ?? null);
    const rows = course === null ? [] : ranking.board(course);
    client.send("ranking:board", { courses, course, rows } satisfies RankingBoard);
  });
  room.onMessage("ranking:profile", (client, raw: unknown) => {
    const parsed = rankingPlayer.safeParse(raw);
    if (!parsed.success) return;
    const id = parsed.data.kind === "session" ? playerId(parsed.data.id) : parsed.data.id;
    client.send("ranking:profile", id ? ranking.profile(id) : null);
  });
}
