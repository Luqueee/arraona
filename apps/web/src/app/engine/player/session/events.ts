import type { PerspectiveCamera } from "three";

import { type Placed, runtime, useGame, type GameState } from "@arraona/shared";
import { restoreStreet, type EventSignal, readRecord, writeRecord } from "@arraona/simulation";
import { useSprint } from "~/shared/network";
import { requestCells, useCells } from "~/shared/world";

import { reach, arrive } from "./arrival";
import { cellsOfCourse } from "./common";
import { endFlight } from "./flight";
import type { Session } from "./session";

export function syncSprint(session: Session) {
  const { course, board, next } = useSprint.getState();
  const { vehicle, event } = session.simulation;
  if (session.sprintId && (!course || event)) {
    session.sprintId = null;
    if (!event) {
      session.markers.setEvent(null);
      vehicle.held = false;
    }
  }
  if (!course || event) return;
  const race = useCells.getState().events.find((e) => e.id === course);
  if (!race) return;
  if (session.sprintId !== course) {
    session.markers.setEvent(race);
    session.sprintId = course;
  }
  vehicle.held = board?.phase !== "running";
  const gate = race.checkpoints[next]!;
  runtime.run.next = next;
  runtime.run.lap = 1;
  runtime.run.distance = Math.hypot(gate.x - vehicle.position.x, gate.z - vehicle.position.z);
}

export function jump(session: Session, to: Placed, dt: number, camera: PerspectiveCamera) {
  const { simulation, rig } = session;
  endFlight(session);
  simulation.jump(to);
  session.sprintId = null;
  session.markers.setEvent(null);
  useGame.setState({ jump: null, eventId: null, eventPhase: "none", result: null });
  simulation.publish(runtime);
  rig.snap(simulation.vehicle.heading);
  // Paused, nothing else moves the camera.
  rig.update(dt, camera, runtime, simulation.vehicle);
  arrive(session);
}

/** Follows what the interface asked for: start, restart or leave an event. */
export function syncEvent(session: Session, { eventId, eventPhase }: GameState) {
  const { simulation, markers } = session;
  if (eventId === null) {
    session.course?.release();
    session.course = null;
    if (!simulation.event) return;
    simulation.leaveEvent();
    markers.setEvent(null);
    return;
  }
  if (eventPhase !== "countdown") return;
  const current = simulation.event;
  // Coming back from the pause menu during the countdown gives the whole of it again.
  if (session.wasPlaying && current?.phase === "countdown" && current.event.id === eventId) return;
  const event = useCells.getState().events.find(({ id }) => id === eventId);
  if (!event) {
    useGame.setState({ eventId: null, eventPhase: "none" });
    return;
  }
  const ids = cellsOfCourse(event);
  if (!reach(session, event, ids)) return;
  session.course?.release();
  session.course = requestCells(ids);
  if (session.trip) arrive(session);
  endFlight(session);
  restoreStreet();
  simulation.startEvent(event, runtime.run, readRecord(eventId));
  markers.setEvent(event);
  session.rig.snap(event.start.heading);
}

export function onSignal(session: Session, signal: EventSignal) {
  const { mixer } = session.audio;
  if (signal === "tick") mixer?.countdownTick();
  else if (signal === "checkpoint") mixer?.checkpoint();
  else if (signal === "lap") mixer?.lap();
  else if (signal === "go") {
    mixer?.go();
    useGame.setState({ eventPhase: "running" });
  } else {
    mixer?.finish();
    const { event } = session.simulation;
    if (!event) return;
    const { time } = runtime.run;
    const best = readRecord(event.event.id);
    const record = !best || time < best.time;
    if (record) writeRecord(event.event.id, { time, splits: event.splits });
    useGame.setState({ eventPhase: "finished", result: event.result(record) });
  }
}
