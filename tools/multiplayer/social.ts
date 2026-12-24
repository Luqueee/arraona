import type { Client, Room } from "@colyseus/core";
import { socialId, socialName, socialText } from "../../app/game/multiplayer/socialProtocol";

type Player = { client: Client; name: string; position?: [number, number]; lastPosition?: number; lastChat?: number };
type Challenge = { ids: [string, string]; distance: [number, number]; endsAt: number };

/** Social state is independent of the city's motion and marker protocols. */
export function registerSocial(
  room: Room,
  racing: (id: string) => boolean,
  saveName: (id: string, name: string) => void,
) {
  const players = new Map<string, Player>();
  const invitations = new Map<string, string>(); // recipient -> sender
  const challenges = new Map<string, Challenge>();
  const offline = new Set<string>();
  const connected = () => [...players].filter(([id]) => !offline.has(id)).map(([id, p]) => ({ id, name: p.name }));
  const roster = () => room.broadcast("social:players", connected());
  const send = (id: string, type: string, data: unknown) => players.get(id)?.client.send(type, data);
  const finish = (challenge: Challenge, winner: string | null, reason: string) => {
    for (const id of challenge.ids) {
      challenges.delete(id);
      send(id, "social:finish", { winner, reason });
    }
  };
  const update = (challenge: Challenge) => {
    challenge.ids.forEach((id, i) => {
      const opponent = challenge.ids[1 - i]!;
      send(id, "social:challenge", {
        opponent: { id: opponent, name: players.get(opponent)?.name ?? "Jugador" },
        mine: challenge.distance[i],
        theirs: challenge.distance[1 - i],
        endsAt: challenge.endsAt,
      });
    });
  };
  room.onMessage("social:sync", (client) => {
    client.send("social:players", connected());
    const challenge = challenges.get(client.sessionId);
    if (challenge) update(challenge);
    const from = invitations.get(client.sessionId);
    if (from && players.has(from)) client.send("social:invite", { id: from, name: players.get(from)!.name });
  });
  room.onMessage("social:name", (client, raw: unknown) => {
    const name = socialName.safeParse(raw),
      player = players.get(client.sessionId);
    if (!name.success || !player) return;
    player.name = name.data;
    saveName(client.sessionId, name.data);
    roster();
  });
  room.onMessage("social:chat", (client, raw: unknown) => {
    const text = socialText.safeParse(raw),
      player = players.get(client.sessionId);
    if (!text.success || !player) return;
    const now = performance.now();
    if (player.lastChat !== undefined && now - player.lastChat < 400) {
      client.send("social:notice", "Espera un momento antes de enviar otro mensaje");
      return;
    }
    player.lastChat = now;
    room.broadcast("social:chat", { id: client.sessionId, name: player.name, text: text.data });
  });
  room.onMessage("social:invite", (client, raw: unknown) => {
    const target = socialId.safeParse(raw),
      sender = players.get(client.sessionId);
    if (
      !target.success ||
      !sender ||
      target.data === client.sessionId ||
      !players.has(target.data) ||
      challenges.has(client.sessionId) ||
      challenges.has(target.data) ||
      racing(client.sessionId) ||
      racing(target.data)
    )
      return;
    invitations.set(target.data, client.sessionId);
    send(target.data, "social:invite", { id: client.sessionId, name: sender.name });
    send(client.sessionId, "social:notice", `Invitación enviada a ${players.get(target.data)!.name}`);
  });
  room.onMessage("social:decline", (client, raw: unknown) => {
    const sender = socialId.safeParse(raw);
    if (!sender.success || invitations.get(client.sessionId) !== sender.data) return;
    invitations.delete(client.sessionId);
    send(sender.data, "social:notice", `${players.get(client.sessionId)?.name ?? "Jugador"} rechazó el reto`);
  });
  room.onMessage("social:accept", (client, raw: unknown) => {
    const sender = socialId.safeParse(raw),
      id = client.sessionId;
    if (!sender.success || invitations.get(id) !== sender.data) return;
    invitations.delete(id);
    if (
      !players.has(sender.data) ||
      challenges.has(sender.data) ||
      challenges.has(id) ||
      racing(sender.data) ||
      racing(id)
    ) {
      send(id, "social:notice", "El reto ya no está disponible");
      return;
    }
    for (const [recipient, from] of invitations) {
      if ([id, sender.data].includes(recipient) || [id, sender.data].includes(from)) {
        invitations.delete(recipient);
        send(recipient, "social:invite-clear", from);
      }
    }
    const challenge: Challenge = { ids: [sender.data, id], distance: [0, 0], endsAt: Date.now() + 120000 };
    for (const playerId of challenge.ids) {
      challenges.set(playerId, challenge);
      const player = players.get(playerId)!;
      player.position = undefined;
      player.lastPosition = undefined;
    }
    update(challenge);
  });
  room.clock.setInterval(() => {
    const now = Date.now();
    for (const challenge of new Set(challenges.values()))
      if (now >= challenge.endsAt) {
        const [a, b] = challenge.distance;
        finish(challenge, a === b ? null : challenge.ids[a > b ? 0 : 1], "Tiempo agotado");
      }
  }, 1000);
  return {
    rename(id: string, name: string) {
      const player = players.get(id);
      if (player && player.name !== name) {
        player.name = name;
        roster();
      }
    },
    busy: (id: string) => challenges.has(id),
    name: (id: string) => players.get(id)?.name ?? "Desconectado",
    forfeit(id: string) {
      const challenge = challenges.get(id);
      if (challenge)
        finish(
          challenge,
          challenge.ids.find((other) => other !== id)!,
          "Cambio de ubicación",
        );
    },
    advance(id: string, x: number, z: number) {
      const challenge = challenges.get(id);
      if (!challenge) return;
      const player = players.get(id)!;
      const now = Date.now();
      if (now >= challenge.endsAt) return;
      if (player.position) {
        const distance = Math.hypot(x - player.position[0], z - player.position[1]);
        const index = challenge.ids[0] === id ? 0 : 1;
        challenge.distance[index] += distance;
        if (challenge.distance[index] >= 300) {
          finish(challenge, id, "Meta alcanzada");
          return;
        }
      }
      player.position = [x, z];
      if (!player.lastPosition || now - player.lastPosition >= 250) {
        player.lastPosition = now;
        update(challenge);
      }
    },
    drop(id: string) {
      offline.add(id);
      roster();
    },
    join(client: Client) {
      offline.delete(client.sessionId);
      const existing = players.get(client.sessionId);
      if (existing) existing.client = client;
      else players.set(client.sessionId, { client, name: `P-${client.sessionId.slice(0, 4)}` });
      roster();
      const challenge = challenges.get(client.sessionId);
      if (challenge) update(challenge);
      const from = invitations.get(client.sessionId);
      if (from && players.has(from)) client.send("social:invite", { id: from, name: players.get(from)!.name });
    },
    leave(client: Client) {
      const id = client.sessionId,
        challenge = challenges.get(id);
      if (challenge)
        finish(
          challenge,
          challenge.ids.find((other) => other !== id)!,
          "Rival desconectado",
        );
      players.delete(id);
      offline.delete(id);
      for (const [recipient, from] of invitations)
        if (recipient === id || from === id) {
          invitations.delete(recipient);
          if (recipient !== id) send(recipient, "social:invite-clear", id);
        }
      roster();
    },
  };
}
