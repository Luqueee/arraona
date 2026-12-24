import type { DriverSnapshot, PublicProfile, RankingBoard } from "@arraona/protocol";

export interface Drivers {
  resume(token: unknown): { id: string; token: string; name: string };
  migrate(id: string, legacy?: DriverSnapshot["stats"], name?: string): void;
  snapshot(id: string): DriverSnapshot;
  favorite(id: string, vehicle: string, enabled: boolean): void;
  update(id: string, patch: Partial<Pick<DriverSnapshot, "preferences" | "name">>): void;
  record(id: string, course: string, place: number, time: number | null): void;
  addDistances(distances: ReadonlyMap<string, number>): void;
}

export interface Ranking {
  courses(): string[];
  board(course: string): RankingBoard["rows"];
  profile(id: string): PublicProfile | null;
}
