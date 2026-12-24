import type { Room } from "@colyseus/sdk";
import { create } from "zustand";
import type { SocialChallenge, SocialInvite, SocialMessage, SocialPlayer } from "./socialProtocol";

type SocialState = {
  connected: boolean; id: string; name: string; players: SocialPlayer[]; messages: SocialMessage[];
  invite: SocialInvite | null; challenge: SocialChallenge | null; notice: string;
};
const savedName = typeof localStorage === "undefined" ? "" : localStorage.getItem("arraona-name") ?? "";
export const useSocial = create<SocialState>(() => ({ connected: false, id: "", name: savedName,
  players: [], messages: [], invite: null, challenge: null, notice: "" }));
let connection: Room | undefined;

export function setSocialName(name: string) {
  name = name.trim().slice(0, 24);
  if (!name) return;
  localStorage.setItem("arraona-name", name);
  useSocial.setState({ name });
  connection?.send("social:name", name);
}
export function sendSocialChat(text: string) {
  text = text.trim().slice(0, 200);
  if (text) connection?.send("social:chat", text);
}
export function inviteSocial(id: string) { connection?.send("social:invite", id); }
export function answerSocial(id: string, accept: boolean) {
  connection?.send(accept ? "social:accept" : "social:decline", id);
  useSocial.setState({ invite: null });
}

export function connectSocial(room: Room): () => void {
  connection = room;
  useSocial.setState({ connected: true, id: room.sessionId });
  if (useSocial.getState().name) room.send("social:name", useSocial.getState().name);
  const unbind = [
    room.onMessage<SocialPlayer[]>("social:players", players => useSocial.setState({ players })),
    room.onMessage<SocialMessage>("social:chat", message => useSocial.setState(state => ({ messages: [...state.messages.slice(-99), message] }))),
    room.onMessage<SocialInvite>("social:invite", invite => useSocial.setState({ invite })),
    room.onMessage<string>("social:invite-clear", id => useSocial.setState(state => ({ invite: state.invite?.id === id ? null : state.invite }))),
    room.onMessage<SocialChallenge>("social:challenge", challenge => useSocial.setState({ challenge, invite: null })),
    room.onMessage<{ winner: string | null; reason: string }>("social:finish", ({ winner, reason }) => {
      const result = winner === null ? "Empate" : winner === room.sessionId ? "¡Has ganado!" : "Has perdido";
      useSocial.setState({ challenge: null, notice: `${result} · ${reason}` });
    }),
    room.onMessage<string>("social:notice", notice => useSocial.setState({ notice })),
  ];
  room.send("social:sync");
  return () => {
    for (const off of unbind) off();
    if (connection !== room) return;
    connection = undefined;
    useSocial.setState({ connected: false, id: "", players: [], invite: null, challenge: null, notice: "" });
  };
}
