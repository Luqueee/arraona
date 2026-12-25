import type { PerspectiveCamera } from "three";

import { runtime, useGame } from "@arraona/shared";
import { specOf, type CarSpec } from "@arraona/vehicles";
import * as Actors from "~/entities/actors";

import type { Session } from "./session";

/** The chosen car: always the same object for the same car, so its body is built only once. */
export function playerCar(): CarSpec {
  const { carId, modId } = useGame.getState();
  return specOf(carId, Actors.findMod(modId));
}

/** Follows the choice made in the menus, and the model once it has loaded. */
export function syncCar(session: Session, dt: number, camera: PerspectiveCamera) {
  // The car that waits on the ground changes when the player is back in it.
  if (session.flight.on) return;
  const { simulation, rig } = session;
  const spec = playerCar();
  const { fittings } = Actors.usePlayerFittings.getState();
  const swap = spec !== simulation.vehicle.spec;
  if (!swap && fittings === session.fittings) return;
  session.fittings = fittings;
  rig.setCar(spec.size, fittings);
  if (!swap) return;
  session.audio.mixer?.changeCar();
  session.flames.clear();
  simulation.swapCar(spec);
  // A run belongs to one car: with another it begins again.
  if (simulation.event && simulation.event.phase !== "finished") {
    simulation.leaveEvent();
    useGame.setState({ eventPhase: "countdown", result: null });
  }
  simulation.publish(runtime);
  // Paused, nothing else moves the camera.
  rig.update(dt, camera, runtime, simulation.vehicle);
}
