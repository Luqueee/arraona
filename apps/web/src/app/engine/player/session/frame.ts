import type { PerspectiveCamera } from "three";

import { profile, record, runtime, useGame, type GameState } from "@arraona/shared";
import { radio } from "~/shared/radio";
import { waterLevel } from "~/shared/world";

import { reach, arrive } from "./arrival";
import { syncCar } from "./car";
import { cellsAround, LENS_DRY } from "./common";
import { syncSprint, jump as jumpTo, syncEvent } from "./events";
import { playBackfires, meetWater, vibrate, mix, updateInterface } from "./feedback";
import { actions, fly, appearAt } from "./flight";
import type { Session } from "./session";

function cancelStaleTrip(session: Session, jump: GameState["jump"], eventId: GameState["eventId"]) {
  const { trip, home } = session;
  if (trip && trip.to !== jump && trip.to !== home && !("id" in trip.to && trip.to.id === eventId)) arrive(session);
}

function updateDestination(session: Session, dt: number, camera: PerspectiveCamera) {
  const { jump, eventId } = useGame.getState();
  if (jump || eventId) session.home = null;
  const { home } = session;
  cancelStaleTrip(session, jump, eventId);
  if (jump && reach(session, jump, cellsAround(jump))) jumpTo(session, jump, dt, camera);
  if (home && reach(session, home, cellsAround(home))) appearAt(session, home, dt, camera);
  if (useGame.getState().phase === "playing") syncEvent(session, useGame.getState());
}

function drive(session: Session, delta: number, camera: PerspectiveCamera, vehicle: Session["simulation"]["vehicle"]) {
  const dt = Math.min(delta, 0.1);
  const { simulation, input, rig } = session;
  rig.lookBack(input.lookBack, vehicle);
  rig.look(input.lookX, input.lookY);
  if (input.zoom !== 1) rig.zoomBy(input.zoom);
  input.controls.viewYaw = rig.yaw;
  session.online?.frame(simulation, input.controls);
  const start = profile ? performance.now() : 0;
  simulation.advance(delta, input.controls, session.benchmark?.beforeStep);
  if (profile) record(profile.simulation, start);
  simulation.publish(runtime);
  rig.jolt(simulation.impact);
  rig.update(dt, camera, runtime, vehicle);
  radio.inside = rig.inside;
  if (!rig.inside) {
    const { position: lens } = camera;
    lens.y = Math.max(lens.y, waterLevel(lens.x, lens.z) + LENS_DRY);
  }
}

function updateEffects(
  session: Session,
  dt: number,
  camera: PerspectiveCamera,
  vehicle: Session["simulation"]["vehicle"],
) {
  const { simulation } = session;
  updateInterface(session, dt);
  session.clock += dt;
  session.skids.update(session.clock, vehicle.wheels);
  session.smoke.update(session.clock, dt, vehicle);
  session.splash.update(session.clock, dt, vehicle);
  meetWater(session);
  session.smoke.steam(session.clock, dt, simulation.trafficView, camera.position.x, camera.position.z);
  playBackfires(session);
}

function play(session: Session, delta: number, camera: PerspectiveCamera, game: GameState) {
  const dt = Math.min(delta, 0.1);
  const { simulation, input } = session;
  const { vehicle } = simulation;
  session.city?.start();
  session.city?.frame(simulation.vehicle);
  syncSprint(session);
  session.peerBodies?.update();
  vehicle.drivetrain.manual = !session.online && game.transmission === "manual";
  vehicle.easy = game.handling === "easy";
  input.poll(dt, runtime.mode);
  actions(session, camera);
  if (session.flight.on) fly(session, delta, dt, camera);
  else drive(session, delta, camera, vehicle);
  session.photo?.(camera);
  if (session.crowd) {
    const start = profile ? performance.now() : 0;
    session.crowd.update(dt, simulation, game.quality);
    if (profile) record(profile.pedestrians, start);
  }
  return vehicle;
}

function updateIdle(session: Session, dt: number, camera: PerspectiveCamera, game: GameState) {
  if ((game.phase === "loading" || game.phase === "menu") && !session.flight.on) {
    session.rig.update(dt, camera, runtime, session.simulation.vehicle);
  }
}

/** Advance one rendered frame while the simulation owns its fixed physics steps. */
export function frame(session: Session, delta: number, camera: PerspectiveCamera, exposure: number) {
  // The render loop can still hold this session for a frame after React has torn it down.
  if (session.disposed) return;
  // A hidden tab returns with a huge delta; nothing should leap because of it.
  const dt = Math.min(delta, 0.1);
  syncCar(session, dt, camera);
  updateDestination(session, dt, camera);
  const game = useGame.getState();
  const playing = game.phase === "playing" && !session.trip;
  // Losing tab focus pauses local input, not membership of the race.
  if (game.phase === "menu" || game.phase === "loading") session.online?.disconnect();
  if (game.phase === "menu") session.city?.start();
  if (playing) {
    const vehicle = play(session, delta, camera, game);
    updateEffects(session, dt, camera, vehicle);
    session.flames.update(session.clock, runtime.car, exposure);
    session.markers.update(dt, runtime.run, session.simulation.event?.phase === "finished", exposure);
    vibrate(session, dt);
  } else {
    updateIdle(session, dt, camera, game);
  }
  session.wasPlaying = playing;
  mix(session, dt, playing, game);
}
