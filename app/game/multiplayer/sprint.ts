import type { Room } from "@colyseus/sdk";
import { create } from "zustand";
import { validated } from "./cityProtocol";
import { sprintBoard, type SprintBoard } from "./sprintProtocol";

let connection: Room | undefined;
export const useSprint = create<{ board: SprintBoard | null; course: string | null; next: number }>(() => ({
  board: null,
  course: null,
  next: 0,
}));
export function enterSprint(join: boolean) {
  connection?.send("sprint", join ? "join" : "leave");
}

export function connectSprint(room: Room) {
  connection = room;
  const boardOff = room.onMessage(
    "sprint:board",
    validated(sprintBoard, (board) => {
      const row = board.rows.find((r) => r.id === room.sessionId);
      const active = row && !row.retired && row.time === null && board.phase !== "lobby" && board.phase !== "finished";
      useSprint.setState({ board, course: active ? board.course : null, next: row?.next ?? 0 });
    }),
  );
  room.send("sprint", "sync");
  return () => {
    boardOff();
    connection = undefined;
    useSprint.setState({ board: null, course: null, next: 0 });
  };
}
