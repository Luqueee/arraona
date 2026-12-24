import type { Room } from "../ports/room";
import type { registerProfiles } from "./profiles";
import type { DrivingEvent, Placed } from "@arraona/shared";
import { gridSize, sprintAction, type SprintBoard } from "@arraona/protocol";
import { gateCrossing } from "@arraona/simulation";
import { compareStandings } from "../domain/competition";

type Entry = SprintBoard["rows"][number] & {
  owner: string;
  slot: Placed;
  ready: boolean;
  x: number;
  z: number;
  distance: number;
  stamp: number;
};

function atGrid(row: Entry | undefined, x: number, z: number) {
  return !!row && !row.ready && Math.hypot(x - row.slot.x, z - row.slot.z) < 3;
}

function sendBoard(room: Room, board: SprintBoard, only?: string) {
  if (only) room.clients.getById(only)?.send("sprint:board", board);
  else room.broadcast("sprint:board", board);
}

/** A public starting grid inside the city, never a separate matchmaking room. */
export function registerSprint(
  room: Room,
  courses: DrivingEvent[],
  social: { busy(id: string): boolean; name(id: string): string },
  profiles: Pick<ReturnType<typeof registerProfiles>, "playerId" | "finish">,
) {
  const entries = new Map<string, Entry>();
  let phase: SprintBoard["phase"] = "lobby";
  let index = 0,
    deadline = 0,
    start = 0,
    nextUpdate = 0;
  let course = courses[index]!;
  const send = (id: string, type: string, data: unknown) => room.clients.getById(id)?.send(type, data);
  const standings = () => [...entries.values()].sort(compareStandings);
  function publish(now: number, only?: string) {
    const board: SprintBoard = {
      course: course.id,
      title: course.name,
      gates: course.checkpoints.length,
      phase,
      seconds: deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0,
      rows: standings().map(({ id, next, time, retired }) => ({ id, next, time, retired, name: social.name(id) })),
    };
    sendBoard(room, board, only);
  }
  function finish(now: number) {
    const started = phase === "running";
    phase = "finished";
    deadline = now + 8000;
    for (const [i, row] of standings().entries()) {
      if (started) profiles.finish(row.owner, course.name, i + 1, row.time);
    }
    publish(now);
  }
  function leave(id: string) {
    const entry = entries.get(id);
    if (!entry || entry.retired || entry.time !== null || phase === "finished") return;
    if (phase === "lobby") {
      entries.delete(id);
      if (entries.size < 2) deadline = 0;
    } else entry.retired = true;
    publish(performance.now());
  }
  room.onMessage("sprint", (client, raw: unknown) => {
    const action = sprintAction.safeParse(raw);
    if (!action.success) return;
    const id = client.sessionId,
      now = performance.now();
    if (action.data === "sync") return publish(now, id);
    if (action.data === "leave") return leave(id);
    if (phase !== "lobby" || entries.size >= gridSize || entries.has(id) || social.busy(id)) return;
    const owner = profiles.playerId(id);
    if (!owner || [...entries.values()].some((entry) => entry.owner === owner)) {
      send(id, "social:notice", "Cada piloto solo puede ocupar una plaza. Usa otro perfil de navegador para competir.");
      return;
    }
    entries.set(id, {
      id,
      owner,
      name: social.name(id),
      next: 0,
      time: null,
      retired: false,
      slot: course.start,
      ready: false,
      x: 0,
      z: 0,
      distance: Infinity,
      stamp: now,
    });
    if (entries.size === 2) deadline = now + 8000;
    publish(now);
  });
  return {
    leave,
    busy: (id: string) => entries.has(id) && phase !== "finished",
    expectsGrid: (id: string, x: number, z: number) => phase === "grid" && atGrid(entries.get(id), x, z),
    relocate(id: string, x: number, z: number) {
      const row = entries.get(id);
      if (!row || phase === "lobby") return;
      if (phase !== "grid" || Math.hypot(x - row.slot.x, z - row.slot.z) >= 3) return leave(id);
      row.ready = true;
    },
    advance(id: string, x: number, z: number, now: number) {
      const row = entries.get(id);
      if (!row?.ready || row.retired || row.time !== null || phase === "finished") return;
      if (phase !== "running") {
        if (Math.hypot(x - row.slot.x, z - row.slot.z) > 3) return leave(id);
      } else {
        const gate = course.checkpoints[row.next]!;
        const fraction = gateCrossing(gate, row, { x, z });
        if (fraction >= 0 && ++row.next === course.checkpoints.length) {
          row.time = Math.round(Math.max(0, row.stamp + (now - row.stamp) * fraction - start));
        }
        const next = course.checkpoints[row.next];
        row.distance = next ? Math.hypot(x - next.x, z - next.z) : 0;
      }
      row.x = x;
      row.z = z;
      row.stamp = now;
    },
    tick(now: number) {
      if (!deadline) return;
      const active = [...entries.values()].filter((row) => !row.retired);
      const previous = phase;
      if (phase === "lobby" && now >= deadline) {
        phase = "grid";
        deadline = now + 30000;
        const { x, z, heading } = course.start;
        active.forEach((row, i) => {
          const offset = (i - 1) * 6.5;
          row.slot = { x: x + Math.sin(heading) * offset, z: z + Math.cos(heading) * offset, heading };
          send(row.id, "spawn", row.slot);
        });
      } else if (phase === "grid" || phase === "countdown") {
        if (active.length < 2 || (phase === "grid" && now >= deadline)) {
          for (const row of active) row.retired = true;
          return finish(now);
        }
        if (phase === "grid" && active.every((row) => row.ready)) {
          phase = "countdown";
          deadline = now + 3000;
        } else if (phase === "countdown" && now >= deadline) {
          phase = "running";
          start = now;
          deadline = now + 600000;
        }
      } else if (phase === "running") {
        if (active.some((row) => row.time !== null)) deadline = Math.min(deadline, now + 30000);
        if (now >= deadline || active.every((row) => row.time !== null)) {
          for (const row of active) if (row.time === null) row.retired = true;
          return finish(now);
        }
      } else if (phase === "finished" && now >= deadline) {
        entries.clear();
        phase = "lobby";
        deadline = 0;
        index = (index + 1) % courses.length;
        course = courses[index]!;
      } else if (now < nextUpdate) return;
      if (phase !== previous || now >= nextUpdate || !deadline) {
        publish(now);
        nextUpdate = now + 200;
      }
    },
  };
}
