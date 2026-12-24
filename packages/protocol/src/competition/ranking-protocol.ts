import { z } from "zod";

export const rankingCourse = z.string().min(1).max(200);
export const rankingPlayer = z.object({ kind: z.enum(["player", "session"]), id: z.string().min(1).max(200) });
export type RankingRow = { id: string; name: string; time: number; wins: number };
export type PublicProfile = {
  id: string;
  name: string;
  meters: number;
  races: number;
  finishes: number;
  wins: number;
  times: { course: string; time: number }[];
};
export type RankingBoard = { courses: string[]; course: string | null; rows: RankingRow[] };
