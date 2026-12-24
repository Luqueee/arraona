import type { Room } from "@colyseus/sdk";
import { create } from "zustand";
import type { PublicProfile, RankingBoard } from "./rankingProtocol";

export const useRanking = create<{ board: RankingBoard | null; profile: PublicProfile | null; profileOpen: boolean }>(
  () => ({ board: null, profile: null, profileOpen: false }),
);
let connection: Room | undefined;
export function loadRanking(course: string | null = null) {
  connection?.send("ranking:board", course);
}
export function loadPublicProfile(kind: "player" | "session", id: string) {
  useRanking.setState({ profile: null, profileOpen: true });
  connection?.send("ranking:profile", { kind, id });
}
export function closePublicProfile() {
  useRanking.setState({ profile: null, profileOpen: false });
}
export function connectRanking(room: Room): () => void {
  connection = room;
  const unbind = [
    room.onMessage<RankingBoard>("ranking:board", (board) => useRanking.setState({ board })),
    room.onMessage<PublicProfile | null>("ranking:profile", (profile) => useRanking.setState({ profile })),
  ];
  loadRanking();
  return () => {
    for (const off of unbind) off();
    if (connection !== room) return;
    connection = undefined;
    useRanking.setState({ board: null, profile: null, profileOpen: false });
  };
}
