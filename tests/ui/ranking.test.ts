import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { Room } from "../../apps/server/src/ports/room";
import { registerRanking } from "../../apps/server/src/application/ranking";
import { createSqliteRanking } from "../../apps/server/src/adapters/sqlite/drivers";

function setup() {
  const db = new Database(":memory:");
  db.run(`CREATE TABLE players (id TEXT PRIMARY KEY, name TEXT NOT NULL, meters REAL NOT NULL DEFAULT 0, secret TEXT);
    CREATE TABLE race_results (player_id TEXT, course TEXT, place INTEGER, time_ms INTEGER);
    INSERT INTO players VALUES ('a', 'Ana', 1234, 'private'), ('b', 'Biel', 500, 'private');
    INSERT INTO race_results VALUES ('a', 'Centro', 1, 12000), ('a', 'Centro', 2, 11000),
      ('b', 'Centro', 1, 10000), ('a', 'Norte', 2, NULL);`);
  const handlers = new Map<string, (client: { send(type: string, value: unknown): void }, value: unknown) => void>();
  const room = {
    onMessage: (type: string, handler: typeof handlers extends Map<string, infer H> ? H : never) =>
      handlers.set(type, handler),
  } as unknown as Room;
  registerRanking(room, createSqliteRanking(db), (session) => (session === "online" ? "a" : undefined));
  const request = (type: string, value: unknown) => {
    let result: unknown;
    handlers.get(type)!(
      {
        send: (_type, data) => {
          result = data;
        },
      },
      value,
    );
    return result;
  };
  return { db, request };
}

describe("public ranking", () => {
  test("orders best completed times by course and exposes only public fields", () => {
    const { db, request } = setup();
    expect(request("ranking:board", "Centro")).toEqual({
      courses: ["Centro"],
      course: "Centro",
      rows: [
        { id: "b", name: "Biel", time: 10000, wins: 1 },
        { id: "a", name: "Ana", time: 11000, wins: 1 },
      ],
    });
    db.close();
  });
  test("looks up connected profiles and excludes unfinished times and private data", () => {
    const { db, request } = setup();
    expect(request("ranking:profile", { kind: "session", id: "online" })).toEqual({
      id: "a",
      name: "Ana",
      meters: 1234,
      races: 3,
      finishes: 2,
      wins: 1,
      times: [{ course: "Centro", time: 11000 }],
    });
    expect(request("ranking:profile", { kind: "session", id: "offline" })).toBeNull();
    expect(request("ranking:profile", { kind: "player", id: "missing" })).toBeNull();
    expect(request("ranking:profile", { kind: "player", id: "" })).toBeUndefined();
    db.close();
  });
});
