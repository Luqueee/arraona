import type { Room } from "@colyseus/sdk";
import { connectProfile } from "~/features/garage";
import { connectRanking, connectSocial, connectSprint, connectWalk, useRace, useSocial } from "~/shared/network";

export function connectSession(room: Room) {
  const close = [
    connectSocial(room),
    connectWalk(room),
    connectSprint(room),
    connectProfile(room),
    connectRanking(room),
    useSocial.subscribe(({ players }, previous) => {
      if (players === previous.players) return;
      const online = players.length;
      useRace.setState({ status: online ? `Sabadell · ${online} en línea` : "", online });
    }),
  ];
  return () => close.forEach((stop) => stop());
}
