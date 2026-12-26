import type { PerspectiveCamera } from "three";

import * as Engine from "@arraona/engine";
import { type Placed, runtime, useGame } from "@arraona/shared";
import { useFlight, idleControls } from "@arraona/simulation";
import { radio } from "~/shared/radio";
import { groundHeight } from "~/shared/world";

import { arrive } from "./arrival";
import { FLY_BACK, cellsAround, areLoaded } from "./common";
import { onInteraction } from "./feedback";
import type { Session } from "./session";

export function actions(session: Session, camera: PerspectiveCamera) {
  const { pressed } = session.input;
  if (session.flight.on) flightActions(session, camera);
  else groundActions(session);
  if (session.takingOff && session.simulation.standStill()) {
    session.takingOff = false;
    session.simulation.leaveBody(session.flight.focus);
    session.flight.start(camera, session.simulation.mode === "foot");
  }
  pressed.interact = pressed.fly = pressed.reset = pressed.view = pressed.headlights = false;
  pressed.highBeams = pressed.fogLights = false;
  flashSignals(session);
  pressed.signalLeft = pressed.signalRight = pressed.hazards = false;
  pressed.shiftUp = pressed.shiftDown = pressed.radioNext = pressed.radioPrevious = false;
}

// Front wheel angles in radians. Ignore small corrections and catch a return past centre.
const ARM_ANGLE = 0.08;
const CANCEL_ANGLE = 0.02;

function cancelAfterTurn(input: Session["input"]) {
  if (input.signalMode !== 1 && input.signalMode !== 2) return;
  const steer = runtime.car.wheels[0]!.steer;
  const towardSignal = input.signalMode === 1 ? steer : -steer;
  if (towardSignal >= ARM_ANGLE) input.signalArmed = true;
  if (input.signalArmed && towardSignal <= CANCEL_ANGLE) {
    input.signalMode = 0;
    input.signalArmed = false;
  }
}

/** Use the traffic blink period; send the same lit phase to the HUD and other drivers. */
function flashSignals({ input, audio }: Session) {
  const { car } = runtime;
  const phase = input.signalMode && (performance.now() - input.signalStart) % 720 < 396 ? input.signalMode : 0;
  const left = !!(phase & 1);
  const right = !!(phase & 2);
  if (car.signalLeft === left && car.signalRight === right) return;
  car.signalLeft = left;
  car.signalRight = right;
  if (runtime.mode === "car") audio.mixer?.indicator(phase !== 0);
}

function toggleLights(input: Session["input"]) {
  const { pressed } = input;
  const mode = pressed.hazards ? 3 : pressed.signalLeft ? 1 : pressed.signalRight ? 2 : 0;
  if (mode) {
    input.signalMode = input.signalMode === mode ? 0 : mode;
    input.signalStart = performance.now();
    input.signalArmed = false;
  }
  cancelAfterTurn(input);
  const { car } = runtime;
  if (pressed.headlights) car.headlights = !car.headlights;
  if (pressed.highBeams) car.highBeams = !car.highBeams;
  if (pressed.fogLights) car.fogLights = !car.fogLights;
}

export function groundActions(session: Session) {
  const { simulation, rig } = session;
  const { pressed } = session.input;
  if (session.sprintId) pressed.interact = pressed.fly = pressed.reset = false;
  if (pressed.fly && !session.online) {
    if (simulation.event) useFlight.setState({ notice: "El dron no vuela durante una prueba" });
    else session.takingOff = true;
  }
  if (!session.online && pressed.interact) onInteraction(session, simulation.interact());
  if (pressed.reset && simulation.mode === "car") {
    if (session.online) session.online.reset = true;
    simulation.resetCar();
    Engine.repairPlayerCar();
    rig.snap(simulation.vehicle.heading);
  }
  if (pressed.view) rig.cycleView();
  if (simulation.mode === "car") toggleLights(session.input);
  if (pressed.shiftUp !== pressed.shiftDown) shift(session, pressed.shiftUp ? 1 : -1);
  if (simulation.mode === "car" && pressed.radioNext !== pressed.radioPrevious)
    void radio.step(pressed.radioNext ? 1 : -1);
}

export function flightActions(session: Session, camera: PerspectiveCamera) {
  const { flight, simulation } = session;
  const { pressed } = session.input;
  const { offering, returning, bare, spot } = useFlight.getState();
  if (returning) return;
  if (pressed.shiftUp !== pressed.shiftDown) flight.shift(pressed.shiftUp ? 1 : -1);
  if (pressed.headlights) useFlight.setState({ bare: !bare });
  if (pressed.fly) useFlight.setState({ offering: !offering, spot: null, bare: false });
  if (!offering) return;
  const { mode, vehicle, walker } = simulation;
  const driving = mode === "car";
  if (pressed.interact) {
    const { position, heading } = driving ? vehicle : walker;
    goDown(session, { x: position.x, z: position.z, heading }, camera);
  } else if (pressed.reset) {
    const { position } = runtime.drone;
    const place = driving ? spot : simulation.standNear(position[0], position[2], flight.yaw);
    if (!place) {
      useFlight.setState({ notice: "Aquí no hay sitio para aterrizar" });
      return;
    }
    if (driving && !areLoaded(cellsAround(place))) {
      useGame.setState({ jump: place });
      return;
    }
    simulation.moveBody(place);
    simulation.publish(runtime);
    const { position: at, heading } = driving ? vehicle : walker;
    goDown(session, { x: at.x, z: at.z, heading }, camera);
  }
}

/** Takes the view back to the player's body, which waits at `home`: flying if it is near, or else in a fade. */
export function goDown(session: Session, home: Placed, camera: PerspectiveCamera) {
  const { flight, simulation, rig } = session;
  const [x, y, z] = runtime.drone.position;
  const far = Math.hypot(x - home.x, y - groundHeight(home.x, home.z, Infinity), z - home.z) > FLY_BACK;
  useFlight.setState({ offering: false });
  if (!far && areLoaded(cellsAround(home))) {
    simulation.prepare(home.x, home.z);
    rig.snap(home.heading);
    // Any time but none: without it the rig, which starts afresh, has no answer.
    aimAtBody(session, 1 / 60, camera);
    if (flight.head(camera.position, home)) return;
    flight.view(0, camera);
  }
  session.home = home;
}

/** Points the camera as it will be once the player is back on the ground. */
export function aimAtBody(session: Session, dt: number, camera: PerspectiveCamera) {
  runtime.mode = session.simulation.mode;
  session.rig.update(dt, camera, runtime, session.simulation.vehicle);
  runtime.mode = "fly";
}

export function fly(session: Session, delta: number, dt: number, camera: PerspectiveCamera) {
  const { flight, simulation, input } = session;
  const { returning } = useFlight.getState();
  const { moveX, moveY } = input.controls;
  if (!returning) flight.turnWheel(dt, input.zoom);
  flight.move(
    dt,
    returning
      ? { moveX: 0, moveY: 0, rise: 0, lookX: 0, lookY: 0 }
      : { moveX, moveY, rise: input.rise, lookX: input.lookX, lookY: input.lookY },
  );
  simulation.advance(delta, idleControls);
  simulation.publish(runtime);
  if (returning) {
    aimAtBody(session, dt, camera);
    const turn = runtime.viewHeading - flight.yaw;
    if (flight.comeBack(dt, camera)) {
      endFlight(session);
      return;
    }
    runtime.viewHeading = flight.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * flight.share;
    return;
  }
  flight.view(dt, camera);
  runtime.viewHeading = flight.yaw;
}

/** The player is back in the body, wherever it waits. */
export function endFlight(session: Session) {
  session.takingOff = false;
  session.home = null;
  if (!session.flight.on) return;
  session.flight.stop();
  session.simulation.returnToBody();
  session.simulation.publish(runtime);
}

export function appearAt(session: Session, home: Placed, dt: number, camera: PerspectiveCamera) {
  endFlight(session);
  session.rig.snap(home.heading);
  session.rig.update(dt, camera, runtime, session.simulation.vehicle);
  arrive(session);
}

export function shift(session: Session, step: 1 | -1) {
  const { vehicle, mode } = session.simulation;
  if (mode !== "car" || !vehicle.drivetrain.manual) return;
  const { mixer } = session.audio;
  if (vehicle.drivetrain.shiftBy(step, vehicle.speed)) mixer?.shift();
  else mixer?.refuse();
}
