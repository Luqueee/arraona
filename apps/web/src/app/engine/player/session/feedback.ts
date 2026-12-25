import * as Engine from "@arraona/engine";
import { runtime, useGame, whereabouts } from "@arraona/shared";
import { type Interaction } from "@arraona/simulation";

import { takeSounds } from "../../stage";
import {
  HINTS,
  DROWNED_HINT,
  REFUSALS,
  REFUSAL_TIME,
  STOPPED,
  EXIT_HINT_AFTER,
  STREET_INTERVAL,
  STREET_REACH,
  STREET_VIEW,
  STRIDE,
  AUDIBLE_KNOCK,
  KNOCK_INTERVAL,
  DRONE_WEIGHT,
  SMOKY_POP,
  SPLASH_DEPTH,
} from "./common";
import type { Session } from "./session";

/** Every pop of the exhaust is heard, and seen where the car shows flames, in the frame it happens. */
export function playBackfires(session: Session) {
  const { vehicle } = session.simulation;
  const { pops, flames } = vehicle.drivetrain.backfire;
  if (pops.length === 0) return;
  for (let i = 0; i < pops.length; i++) {
    session.audio.mixer?.backfire(pops[i]!);
    const strength = flames[i]!;
    if (!strength) continue;
    for (const exhaust of session.fittings.exhausts) {
      session.flames.fire(session.clock, strength, exhaust);
      if (strength > SMOKY_POP) cough(session, exhaust, strength);
    }
  }
  pops.length = flames.length = 0;
}

export function cough(session: Session, { position: [x, y, z], direction }: Engine.Exhaust, strength: number) {
  const { quaternion, position } = runtime.car;
  const at = session.outlet.set(x, y, z).applyQuaternion(session.turn.fromArray(quaternion));
  const way = session.jet.fromArray(direction).applyQuaternion(session.turn);
  const { velocity: v } = session.simulation.vehicle;
  session.smoke.cough(
    session.clock,
    position[0] + at.x,
    position[1] + at.y,
    position[2] + at.z,
    v.x * 0.45 + way.x * 1.6,
    0.25,
    v.z * 0.45 + way.z * 1.6,
    strength,
  );
}

/** The splash of a car or a person that falls or drives into water. */
export function meetWater(session: Session) {
  const { vehicle, walker, mode } = session.simulation;
  const wasWet = session.wet;
  const onFoot = mode === "foot";
  const depth = onFoot ? walker.wade : vehicle.wading.depth;
  session.wet = depth > SPLASH_DEPTH;
  if (wasWet || !session.wet || session.flight.on) return;
  const { x, y, z } = onFoot ? walker.position : vehicle.position;
  const { velocity: v } = vehicle;
  const strength = onFoot ? 0.12 + walker.speed * 0.04 : Math.min(1, Math.hypot(v.x, v.y, v.z) / 14);
  session.splash.burst(x, y + depth, z, strength, onFoot ? 0.25 : vehicle.size.width * 0.8);
  session.audio.mixer?.splash(strength);
}

export function vibrate(session: Session, dt: number) {
  const { vehicle, impact } = session.simulation;
  session.thud = Math.max(session.thud - dt * 4, Math.min(1, impact / 8));
  if (runtime.mode !== "car") return;
  const { rumble, squeal, scrabble } = vehicle;
  session.input.vibrate(dt, session.thud + rumble * 0.4, rumble * 0.45 + squeal * 0.3 + scrabble * 0.5);
}

export function onInteraction(session: Session, done: Interaction) {
  const { mixer } = session.audio;
  if (done === "blocked" || done === "moving") {
    session.refusal = done;
    session.refusalTimer = REFUSAL_TIME;
  }
  if (done === "enter") mixer?.starter();
  if (done === "enter" || done === "exit") mixer?.door();
}

/** Pushes the few values React shows, only when they change. */
export function updateInterface(session: Session, dt: number) {
  const { simulation } = session;
  session.refusalTimer = simulation.mode === "car" ? session.refusalTimer - dt : 0;
  const { action } = simulation;
  session.restTimer = action === "exit" && Math.abs(simulation.vehicle.speed) < STOPPED ? session.restTimer + dt : 0;
  const offered = action === "enter" || session.restTimer > EXIT_HINT_AFTER ? action : null;
  const offer = offered === "exit" && simulation.vehicle.wading.drowned ? DROWNED_HINT : offered && HINTS[offered];
  const hint = session.refusalTimer > 0 ? REFUSALS[session.refusal] : offer;
  const { hint: shown, streetName } = useGame.getState();
  if (hint !== shown) useGame.setState({ hint });

  session.streetTimer -= dt;
  if (session.streetTimer > 0) return;
  session.streetTimer = STREET_INTERVAL;
  const [x, , z] = whereabouts();
  const reach = STREET_REACH + (session.flight.on ? STREET_VIEW * Math.max(0, runtime.drone.height) : 0);
  const name = simulation.streets.nearest(x, z, reach, "named") ? simulation.streets.hit.name : "";
  if (name !== streetName) useGame.setState({ streetName: name });
}

export function engineSound(session: Session) {
  const { sound, flight } = session;
  const { vehicle } = session.simulation;
  const { drivetrain } = vehicle;
  const { engine } = vehicle.spec;
  sound.voice = engine.id;
  sound.synthesis = engine.synthesis;
  sound.turbos = engine.turbos;
  sound.release = engine.release;
  sound.engineOn = drivetrain.running && !flight.on;
  sound.rpm = drivetrain.rpm;
  sound.load = drivetrain.load;
  sound.throttle = drivetrain.plate;
  sound.boost = drivetrain.boost;
  sound.compressors = drivetrain.compressorPressures;
  sound.upshifting = drivetrain.upshifting;
}

export function mix(
  session: Session,
  dt: number,
  playing: boolean,
  { volume, timeOfDay }: Pick<ReturnType<typeof useGame.getState>, "volume" | "timeOfDay">,
) {
  const { mixer } = session.audio;
  const { flight } = session;
  const { vehicle, walker } = session.simulation;
  const knock = flight.on ? flight.knock * DRONE_WEIGHT : session.simulation.impact;
  session.simulation.impact = 0;
  session.knockTimer -= dt;
  if (!mixer) return;
  const { sound } = session;
  sound.playing = playing;
  sound.volume = volume;
  sound.driving = runtime.mode === "car";
  engineSound(session);
  sound.speed = vehicle.speed;
  sound.squeal = vehicle.squeal;
  sound.scrabble = vehicle.scrabble;
  sound.rumble = vehicle.rumble;
  sound.rumbleRate = vehicle.rumbleRate;
  sound.wash = sound.driving ? Math.min(1, vehicle.wading.depth / 0.2) * Math.min(1, Math.abs(vehicle.speed) / 9) : 0;
  sound.airspeed = Math.hypot(...runtime.drone.velocity);
  sound.rotors = flight.on ? flight.effort : 0;
  sound.timeOfDay = timeOfDay;
  mixer.update(sound);
  if (!playing) return;

  takeSounds(mixer.breaking);
  if (knock > AUDIBLE_KNOCK && session.knockTimer <= 0) {
    mixer.collision(knock);
    session.knockTimer = KNOCK_INTERVAL;
  }
  if (runtime.mode !== "foot") return;
  if (walker.landing > 0) {
    mixer.landing(walker.landing);
    walker.landing = 0;
  }
  const { gait } = walker;
  if (gait !== "walk" && gait !== "run") {
    // The first step after standing still lands early.
    session.stride = STRIDE.walk * 0.7;
    return;
  }
  session.stride += walker.speed * dt;
  if (session.stride < STRIDE[gait]) return;
  session.stride = 0;
  if (walker.wade < SPLASH_DEPTH) return mixer.footstep(gait === "run");
  mixer.splash(0.05 + walker.speed * 0.03);
  session.splash.step(walker);
}
