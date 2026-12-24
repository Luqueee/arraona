import RAPIER from "@dimforge/rapier3d-compat";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { Group, Quaternion, Vector3 } from "three";
import type { PerspectiveCamera } from "three";
import { GameAudio } from "../audio/GameAudio";
import type { AudioFrame } from "../audio/GameAudio";
import { CharacterVisual, Driver } from "../character/CharacterVisual";
import { cellAt } from "../contracts";
import type { CellId, DrivingEvent, Placed } from "../contracts";
import { onRestoreStreet, restoreStreet } from "../destruction/restore";
import { setStreet, takeSounds } from "../destruction/stage";
import { onTrack } from "../mode";
import { room, TrackClient, useRace } from "../multiplayer/client";
import { capture } from "../frameCapture";
import { profile, record } from "../profile";
import { CityClient } from "../multiplayer/city";
import { PeerBodies } from "./physics/peerBodies";
import { radio } from "../radio/player";
import { runtime, useGame, whereabouts } from "../state";
import type { GameState } from "../state";
import { createTraffic } from "../traffic/traffic";
import {
  type CarFittings,
  CarVisual,
  ParkedCars,
  PeerCars,
  RivalCar,
  TrafficCars,
  usePlayerFittings,
} from "../vehicle/CarVisual";
import { repairPlayerCar } from "../vehicle/damage";
import { findMod } from "../vehicle/mods";
import { cells, groundHeight, requestCells, useCells, waterLevel } from "../world/cells";
import { useSprint } from "../multiplayer/sprint";
import type { CellRequest, LoadedCell } from "../world/cells";
import { closuresOf, stubTest } from "../world/closures/closures";
import { CameraRig } from "./camera";
import { specOf } from "./carSpecs";
import type { CarSpec } from "./carSpecs";
import type { GroundHeight } from "./physics/colliders";
import { EventMarkers } from "./eventMarkers";
import type { EventSignal } from "./eventRunner";
import { ExhaustFlames, type Exhaust } from "./effects/exhaustFlames";
import { Flight, useFlight } from "./flight";
import { Input, type InputState } from "./input";
import { Crowd, Pedestrians } from "./Pedestrians";
import { readRecord, writeRecord } from "./records";
import { idleControls, Simulation } from "./simulation";
import type { Interaction } from "./simulation";
import type { ParkedCar } from "./spawn";
import type { MapCell, StaticWorld } from "./physics/staticWorld";
import { SkidMarks } from "./effects/skidMarks";
import { Splash } from "./effects/splash";
import { TyreSmoke } from "./effects/tyreSmoke";

const HINTS = { enter: "Entrar al coche", exit: "Salir del coche" } as const;
const DROWNED_HINT = "Motor ahogado: salir del coche";
/** Why the driver cannot get out, shown for a moment. */
const REFUSALS = { blocked: "No hay sitio para salir", moving: "Frena para salir" } as const;
const REFUSAL_TIME = 1.6;
/** Slower than this the car counts as stopped, m/s. */
const STOPPED = 0.3;
/** Getting out is only suggested to someone who has clearly stopped, seconds. */
const EXIT_HINT_AFTER = 2;
const STREET_INTERVAL = 0.5;
const STREET_REACH = 35;
/** From the air that is this share of the height more. */
const STREET_VIEW = 0.3;
/** Distance covered per footfall. */
const STRIDE = { walk: 0.74, run: 1.25 } as const;
/** Knocks below this many m/s make no sound, and the next one waits a moment. */
const AUDIBLE_KNOCK = 0.7;
const KNOCK_INTERVAL = 0.14;
/** The drone hits a wall with less of a bang than the car. */
const DRONE_WEIGHT = 0.12;
/** From farther than this the drone does not fly back to the player: the picture fades, metres. */
const FLY_BACK = 400;
/** Fade in after a jump across town, milliseconds. */
const JUMP_FADE = 250;
/** The game begins in this cell. */
const START_CELL: CellId = "0_0";
/** Cells within this distance of where the player is set down have to be there, metres. */
const ARRIVAL_REACH = 150;
/** Of the course of an event, this many cells are kept from before the countdown until the event is over. */
const COURSE_CELLS = 4;

/** Stronger pops leave a puff of smoke behind. */
const SMOKY_POP = 0.6;

declare global {
  interface Window {
    /** Hooks for automated tests. */
    __arraona?: {
      capture?: typeof capture;
      teleport(x: number, z: number, heading: number): Promise<void>;
      state(): typeof runtime & { phase: string; profile: typeof profile };
      frame(x: number, z: number, height: number, targetX: number, targetZ: number, rise: number): Promise<void>;
      input(partial: Partial<InputState>, seconds: number): Promise<void>;
    };
  }
}

/** The cells around a place, its own first. */
function cellsAround({ x, z }: { x: number; z: number }): CellId[] {
  const ids = new Set<CellId>([cellAt(x, z)]);
  for (const dx of [-ARRIVAL_REACH, ARRIVAL_REACH])
    for (const dz of [-ARRIVAL_REACH, ARRIVAL_REACH]) ids.add(cellAt(x + dx, z + dz));
  return [...ids];
}

/** The cells around the start of an event and then those of its course, in driving order. */
function cellsOfCourse({ start, path }: DrivingEvent): CellId[] {
  const ids = new Set(cellsAround(start));
  for (let i = 0; i < path.length && ids.size < COURSE_CELLS; i += 2) ids.add(cellAt(path[i]!, path[i + 1]!));
  return [...ids];
}

/** The lens stays this far above water, metres. */
const LENS_DRY = 0.25;
/** Falling into this much water splashes, metres. */
const SPLASH_DEPTH = 0.08;

/** What the drone flies over. */
const openHeight: GroundHeight = (x, z, y) => Math.max(groundHeight(x, z, y), waterLevel(x, z));

const areLoaded = (ids: readonly CellId[]) => ids.every((id) => cells.loaded.has(id) || !cells.exists(id));

/** With barriers where a street ends at the end of the map, and nobody parked behind the last junction before them. */
const asMapCell = (cell: LoadedCell): MapCell => ({
  id: cell.id,
  x: cell.x,
  z: cell.z,
  physics: cell.physics,
  barriers: closuresOf(cell),
  keepClear: stubTest(cell),
});

/** The way to a place that is still loading. The game stands still behind a veil until the player can be set down. */
interface Trip {
  /** What it is for: the jump or the event asked for. */
  to: Placed | DrivingEvent;
  request: CellRequest;
  arrived: boolean;
}

/** The non-React half of the game: physics, input, camera and sound, advanced once per frame. */
class Session {
  readonly online = room ? new TrackClient() : null;
  private readonly city = onTrack ? null : new CityClient();
  private readonly peerBodies: PeerBodies | null;
  readonly simulation: Simulation;
  readonly crowd = onTrack ? null : new Crowd();
  /** Everything the session itself draws. */
  readonly scenery = new Group();
  private readonly skids = new SkidMarks();
  private readonly smoke = new TyreSmoke();
  private readonly splash = new Splash();
  /** Whoever the player moves was in the water in the last frame. */
  private wet = false;
  private photo: ((camera: PerspectiveCamera) => void) | null = null;
  private readonly flames = new ExhaustFlames();
  private readonly markers: EventMarkers;
  private readonly traffic = onTrack ? undefined : createTraffic();
  private readonly input: Input;
  private readonly rig: CameraRig;
  private readonly flight: Flight;
  /** The drone is about to take off, once the car has stopped. */
  private takingOff = false;
  /** Where the player's body waits, while the view is to appear there without flying. */
  private home: Placed | null = null;
  private readonly audio = new GameAudio();
  private readonly sound: AudioFrame = {
    playing: false,
    volume: 0,
    driving: false,
    voice: "vallesa",
    engineOn: false,
    rpm: 0,
    load: 0,
    throttle: 0,
    boost: 0,
    upshifting: false,
    speed: 0,
    squeal: 0,
    scrabble: 0,
    rumble: 0,
    rumbleRate: 0,
    wash: 0,
    airspeed: 0,
    rotors: 0,
    timeOfDay: 0,
  };
  /** Seconds played; marks and smoke stand still while paused. */
  private clock = 0;
  private wasPlaying = false;
  private restTimer = 0;
  private thud = 0;
  private streetTimer = 0;
  private refusal: keyof typeof REFUSALS = "blocked";
  private refusalTimer = 0;
  private stride = 0;
  private knockTimer = 0;

  private disposed = false;
  /** Those of the car on screen, as the camera last got them. */
  private fittings: CarFittings;
  private trip: Trip | null = null;
  /** Keeps the cells of the course while an event is on. */
  private course: CellRequest | null = null;
  private readonly unsubscribe: () => void;
  private readonly unrestore: () => void;
  private readonly turn = new Quaternion();
  private readonly outlet = new Vector3();
  private readonly jet = new Vector3();

  constructor(private readonly canvas: HTMLCanvasElement) {
    const centre = cells.loaded.get(START_CELL);
    const start = centre?.physics.start;
    if (!start) throw new Error(`Cell ${START_CELL} has nowhere to start`);
    const spec = this.playerCar();
    this.simulation = new Simulation(
      RAPIER,
      { cells: useCells.getState().known, loaded: [...cells.loaded.values()].map(asMapCell), groundHeight, waterLevel },
      start,
      spec,
      runtime.traffic,
      this.traffic,
    );
    this.peerBodies = this.city ? new PeerBodies(RAPIER, this.simulation.physics) : null;
    const builtWith = new Set(cells.loaded.keys());
    this.unsubscribe = cells.subscribe({
      arrive: (cell) => {
        // The cells loaded so far are announced as well.
        if (!builtWith.delete(cell.id)) this.simulation.addCell(asMapCell(cell));
      },
      leave: (cell) => this.simulation.removeCell(cell),
    });
    this.unrestore = onRestoreStreet(() => this.simulation.restoreParked());
    setStreet(this.simulation.street);
    this.simulation.onSignal = this.onSignal;
    this.simulation.onLeave = this.onInteraction;
    const crowd = this.crowd;
    if (crowd) this.simulation.onVehicles = (vehicle, cars) => crowd.collide(this.simulation.physics, vehicle, cars);
    this.markers = new EventMarkers((x, z) => groundHeight(x, z, Infinity));
    this.scenery.add(this.skids.mesh, this.smoke.mesh, this.splash.mesh, this.flames.mesh, this.markers.group);
    this.input = new Input(canvas);
    this.fittings = usePlayerFittings.getState().fittings;
    this.rig = new CameraRig(RAPIER, this.simulation.physics, spec.size, this.fittings);
    this.rig.snap(start.heading);
    this.flight = new Flight(RAPIER, this.simulation.physics, this.simulation.ground, openHeight, runtime.drone);
    this.simulation.publish(runtime);

    window.__arraona = {
      capture: profile ? capture : undefined,
      frame: async (x, z, height, targetX, targetZ, rise) => {
        const ids = [...new Set([cellAt(x, z), cellAt(targetX, targetZ)])];
        if (!ids.every(cells.exists)) throw new Error(`Missing map cells for photograph: ${ids}`);
        const request = requestCells(ids);
        try {
          await request.visible;
          const ground = openHeight(x, z, Infinity);
          this.photo = (camera) => {
            camera.position.set(x, ground + height, z);
            camera.lookAt(targetX, ground + rise, targetZ);
          };
        } finally {
          request.release();
        }
      },
      teleport: async (x, z, heading) => {
        this.photo = null;
        const at = this.simulation.ground.clamp(x, z);
        const request = requestCells([cellAt(at.x, at.z)]);
        await request.ready;
        this.endFlight();
        this.simulation.teleport(x, z, heading);
        this.simulation.publish(runtime);
        this.rig.snap(heading);
        request.release();
      },
      state: () => {
        const { phase, hint, streetName } = useGame.getState();
        const online = this.city
          ? useRace.getState()
          : this.online && { ...useRace.getState(), position: this.online.car.position };
        return structuredClone({
          ...runtime,
          phase,
          hint,
          streetName,
          online,
          profile,
          pedestrians: this.crowd?.people ?? [],
        });
      },
      input: (partial, seconds) => this.input.play(partial, seconds),
    };
  }

  dispose() {
    this.disposed = true;
    this.online?.disconnect();
    this.city?.disconnect();
    this.peerBodies?.dispose();
    this.crowd?.dispose(this.simulation.physics);
    delete window.__arraona;
    this.unsubscribe();
    this.unrestore();
    this.trip?.request.release();
    this.course?.release();
    this.flight.stop();
    this.input.dispose();
    this.audio.dispose();
    this.skids.dispose();
    this.smoke.dispose();
    this.splash.dispose();
    this.flames.dispose();
    this.markers.dispose();
    setStreet(null);
    this.simulation.dispose();
    this.traffic?.dispose();
  }

  frame(delta: number, camera: PerspectiveCamera, exposure: number) {
    // The render loop can still hold this session for a frame after React has torn it down.
    if (this.disposed) return;
    const { simulation, input, rig } = this;
    // A hidden tab returns with a huge delta; nothing should leap because of it.
    const dt = Math.min(delta, 0.1);
    this.syncCar(dt, camera);
    const { jump, eventId } = useGame.getState();
    if (jump || eventId) this.home = null;
    const { trip, home } = this;
    if (trip && trip.to !== jump && trip.to !== home && !("id" in trip.to && trip.to.id === eventId)) this.arrive();
    if (jump && this.reach(jump, cellsAround(jump))) this.jump(jump, dt, camera);
    if (home && this.reach(home, cellsAround(home))) this.appearAt(home, dt, camera);
    if (useGame.getState().phase === "playing") this.syncEvent(useGame.getState());
    const game = useGame.getState();
    const { vehicle } = simulation;
    const playing = game.phase === "playing" && !this.trip;
    // Losing tab focus pauses local input, not membership of the race.
    if (game.phase === "menu" || game.phase === "loading") this.online?.disconnect();
    if (game.phase === "menu") this.city?.start();
    if (playing) {
      this.city?.start();
      this.city?.frame(simulation.vehicle);
      this.syncSprint();
      this.peerBodies?.update();
      vehicle.drivetrain.manual = !this.online && game.transmission === "manual";
      vehicle.easy = game.handling === "easy";
      input.poll(dt, runtime.mode);
      this.actions(camera);
      if (this.flight.on) this.fly(delta, dt, camera);
      else {
        rig.lookBack(input.lookBack, vehicle);
        rig.look(input.lookX, input.lookY);
        if (input.zoom !== 1) rig.zoomBy(input.zoom);
        input.controls.viewYaw = rig.yaw;
        this.online?.frame(simulation, input.controls);
        const start = profile ? performance.now() : 0;
        simulation.advance(delta, input.controls);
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
      this.photo?.(camera);
      if (this.crowd) {
        const start = profile ? performance.now() : 0;
        this.crowd.update(dt, simulation, game.quality);
        if (profile) record(profile.pedestrians, start);
      }
      this.interface(dt);
      this.clock += dt;
      this.skids.update(this.clock, vehicle.wheels);
      this.smoke.update(this.clock, dt, vehicle);
      this.splash.update(this.clock, dt, vehicle);
      this.meetWater();
      this.smoke.steam(this.clock, dt, simulation.trafficView, camera.position.x, camera.position.z);
      this.playBackfires();
      this.flames.update(this.clock, runtime.car, exposure);
      this.markers.update(dt, runtime.run, simulation.event?.phase === "finished", exposure);
      this.vibrate(dt);
    } else if ((game.phase === "loading" || game.phase === "menu") && !this.flight.on) {
      rig.update(dt, camera, runtime, vehicle);
    }
    this.wasPlaying = playing;
    this.mix(dt, playing, game.volume, game.timeOfDay);
  }

  /** The chosen car: always the same object for the same car, so its body is built only once. */
  private playerCar(): CarSpec {
    const { carId, modId } = useGame.getState();
    return specOf(carId, findMod(modId));
  }

  /** Follows the choice made in the menus, and the model once it has loaded. */
  private syncCar(dt: number, camera: PerspectiveCamera) {
    // The car that waits on the ground changes when the player is back in it.
    if (this.flight.on) return;
    const { simulation, rig } = this;
    const spec = this.playerCar();
    const { fittings } = usePlayerFittings.getState();
    const swap = spec !== simulation.vehicle.spec;
    if (!swap && fittings === this.fittings) return;
    this.fittings = fittings;
    rig.setCar(spec.size, fittings);
    if (!swap) return;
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

  /**
   * Whether the player can be set down there now. If not, draws the veil and asks for the cells; to be called again
   * every frame until it says yes, which lifts the veil.
   */
  private reach(to: Trip["to"], ids: readonly CellId[]): boolean {
    if (this.trip?.to !== to) {
      this.trip?.request.release();
      this.trip = null;
      if (areLoaded(ids)) return true;
      const trip: Trip = { to, request: requestCells(ids), arrived: false };
      this.trip = trip;
      void trip.request.visible.then(() => (trip.arrived = true));
      this.canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: JUMP_FADE, fill: "forwards" });
    }
    return this.trip.arrived;
  }

  private sprintId: string | null = null;

  private syncSprint() {
    const { course, board, next } = useSprint.getState();
    const { vehicle, event } = this.simulation;
    if (this.sprintId && (!course || event)) {
      this.sprintId = null;
      if (!event) {
        this.markers.setEvent(null);
        vehicle.held = false;
      }
    }
    if (!course || event) return;
    const race = useCells.getState().events.find((e) => e.id === course);
    if (!race) return;
    if (this.sprintId !== course) {
      this.markers.setEvent(race);
      this.sprintId = course;
    }
    vehicle.held = board?.phase !== "running";
    const gate = race.checkpoints[next]!;
    runtime.run.next = next;
    runtime.run.lap = 1;
    runtime.run.distance = Math.hypot(gate.x - vehicle.position.x, gate.z - vehicle.position.z);
  }

  private jump(to: Placed, dt: number, camera: PerspectiveCamera) {
    const { simulation, rig } = this;
    this.endFlight();
    simulation.jump(to);
    this.sprintId = null;
    this.markers.setEvent(null);
    useGame.setState({ jump: null, eventId: null, eventPhase: "none", result: null });
    simulation.publish(runtime);
    rig.snap(simulation.vehicle.heading);
    // Paused, nothing else moves the camera.
    rig.update(dt, camera, runtime, simulation.vehicle);
    this.arrive();
  }

  /** Lifts the veil. The cells need no holding any more: they stay because the player is there, or go if not. */
  private arrive() {
    this.trip?.request.release();
    this.trip = null;
    this.canvas.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: JUMP_FADE,
      easing: "ease-out",
      fill: "forwards",
    });
  }

  /** Follows what the interface asked for: start, restart or leave an event. */
  private syncEvent({ eventId, eventPhase }: GameState) {
    const { simulation, markers } = this;
    if (eventId === null) {
      this.course?.release();
      this.course = null;
      if (!simulation.event) return;
      simulation.leaveEvent();
      markers.setEvent(null);
      return;
    }
    if (eventPhase !== "countdown") return;
    const current = simulation.event;
    // Coming back from the pause menu during the countdown gives the whole of it again.
    if (this.wasPlaying && current?.phase === "countdown" && current.event.id === eventId) return;
    const event = useCells.getState().events.find(({ id }) => id === eventId);
    if (!event) {
      useGame.setState({ eventId: null, eventPhase: "none" });
      return;
    }
    const ids = cellsOfCourse(event);
    if (!this.reach(event, ids)) return;
    this.course?.release();
    this.course = requestCells(ids);
    if (this.trip) this.arrive();
    this.endFlight();
    restoreStreet();
    simulation.startEvent(event, runtime.run, readRecord(eventId));
    markers.setEvent(event);
    this.rig.snap(event.start.heading);
  }

  private readonly onSignal = (signal: EventSignal) => {
    const { mixer } = this.audio;
    if (signal === "tick") mixer?.countdownTick();
    else if (signal === "checkpoint") mixer?.checkpoint();
    else if (signal === "lap") mixer?.lap();
    else if (signal === "go") {
      mixer?.go();
      useGame.setState({ eventPhase: "running" });
    } else {
      mixer?.finish();
      const { event } = this.simulation;
      if (!event) return;
      const { time } = runtime.run;
      const best = readRecord(event.event.id);
      const record = !best || time < best.time;
      if (record) writeRecord(event.event.id, { time, splits: event.splits });
      useGame.setState({ eventPhase: "finished", result: event.result(record) });
    }
  };

  /** Every pop of the exhaust is heard, and seen where the car shows flames, in the frame it happens. */
  private playBackfires() {
    const { vehicle } = this.simulation;
    const { pops, spec } = vehicle.drivetrain.backfire;
    if (pops.length === 0) return;
    for (const strength of pops) {
      this.audio.mixer?.backfire(strength);
      if (!spec.flames) continue;
      for (const exhaust of this.fittings.exhausts) {
        this.flames.fire(this.clock, strength, exhaust);
        if (strength > SMOKY_POP) this.cough(exhaust, strength);
      }
    }
    pops.length = 0;
  }

  private cough({ position: [x, y, z], direction }: Exhaust, strength: number) {
    const { quaternion, position } = runtime.car;
    const at = this.outlet.set(x, y, z).applyQuaternion(this.turn.fromArray(quaternion));
    const way = this.jet.fromArray(direction).applyQuaternion(this.turn);
    const { velocity: v } = this.simulation.vehicle;
    this.smoke.cough(
      this.clock,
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
  private meetWater() {
    const { vehicle, walker, mode } = this.simulation;
    const wasWet = this.wet;
    const onFoot = mode === "foot";
    const depth = onFoot ? walker.wade : vehicle.wading.depth;
    this.wet = depth > SPLASH_DEPTH;
    if (wasWet || !this.wet || this.flight.on) return;
    const { x, y, z } = onFoot ? walker.position : vehicle.position;
    const { velocity: v } = vehicle;
    const strength = onFoot ? 0.12 + walker.speed * 0.04 : Math.min(1, Math.hypot(v.x, v.y, v.z) / 14);
    this.splash.burst(x, y + depth, z, strength, onFoot ? 0.25 : vehicle.size.width * 0.8);
    this.audio.mixer?.splash(strength);
  }

  private vibrate(dt: number) {
    const { vehicle, impact } = this.simulation;
    this.thud = Math.max(this.thud - dt * 4, Math.min(1, impact / 8));
    if (runtime.mode !== "car") return;
    const { rumble, squeal, scrabble } = vehicle;
    this.input.vibrate(dt, this.thud + rumble * 0.4, rumble * 0.45 + squeal * 0.3 + scrabble * 0.5);
  }

  private readonly onInteraction = (done: Interaction) => {
    const { mixer } = this.audio;
    if (done === "blocked" || done === "moving") {
      this.refusal = done;
      this.refusalTimer = REFUSAL_TIME;
    }
    if (done === "enter") mixer?.starter();
    if (done === "enter" || done === "exit") mixer?.door();
  };

  private actions(camera: PerspectiveCamera) {
    const { pressed } = this.input;
    if (this.flight.on) this.flightActions(camera);
    else this.groundActions();
    if (this.takingOff && this.simulation.standStill()) {
      this.takingOff = false;
      this.simulation.leaveBody(this.flight.focus);
      this.flight.start(camera, this.simulation.mode === "foot");
    }
    pressed.interact = pressed.fly = pressed.reset = pressed.view = pressed.headlights = false;
    pressed.shiftUp = pressed.shiftDown = pressed.radioNext = pressed.radioPrevious = false;
  }

  private groundActions() {
    const { simulation, rig } = this;
    const { pressed } = this.input;
    if (this.sprintId) pressed.interact = pressed.fly = pressed.reset = false;
    if (pressed.fly && !this.online) {
      if (simulation.event) useFlight.setState({ notice: "El dron no vuela durante una prueba" });
      else this.takingOff = true;
    }
    if (!this.online && pressed.interact) this.onInteraction(simulation.interact());
    if (pressed.reset && simulation.mode === "car") {
      if (this.online) this.online.reset = true;
      simulation.resetCar();
      repairPlayerCar();
      rig.snap(simulation.vehicle.heading);
    }
    if (pressed.view) rig.cycleView();
    if (pressed.headlights && simulation.mode === "car") runtime.car.headlights = !runtime.car.headlights;
    if (pressed.shiftUp !== pressed.shiftDown) this.shift(pressed.shiftUp ? 1 : -1);
    if (simulation.mode === "car" && pressed.radioNext !== pressed.radioPrevious)
      void radio.step(pressed.radioNext ? 1 : -1);
  }

  private flightActions(camera: PerspectiveCamera) {
    const { flight, simulation } = this;
    const { pressed } = this.input;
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
      this.goDown({ x: position.x, z: position.z, heading }, camera);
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
      this.goDown({ x: at.x, z: at.z, heading }, camera);
    }
  }

  /** Takes the view back to the player's body, which waits at `home`: flying if it is near, or else in a fade. */
  private goDown(home: Placed, camera: PerspectiveCamera) {
    const { flight, simulation, rig } = this;
    const [x, y, z] = runtime.drone.position;
    const far = Math.hypot(x - home.x, y - groundHeight(home.x, home.z, Infinity), z - home.z) > FLY_BACK;
    useFlight.setState({ offering: false });
    if (!far && areLoaded(cellsAround(home))) {
      simulation.prepare(home.x, home.z);
      rig.snap(home.heading);
      // Any time but none: without it the rig, which starts afresh, has no answer.
      this.aimAtBody(1 / 60, camera);
      if (flight.head(camera.position, home)) return;
      flight.view(0, camera);
    }
    this.home = home;
  }

  /** Points the camera as it will be once the player is back on the ground. */
  private aimAtBody(dt: number, camera: PerspectiveCamera) {
    runtime.mode = this.simulation.mode;
    this.rig.update(dt, camera, runtime, this.simulation.vehicle);
    runtime.mode = "fly";
  }

  private fly(delta: number, dt: number, camera: PerspectiveCamera) {
    const { flight, simulation, input } = this;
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
      this.aimAtBody(dt, camera);
      const turn = runtime.viewHeading - flight.yaw;
      if (flight.comeBack(dt, camera)) {
        this.endFlight();
        return;
      }
      runtime.viewHeading = flight.yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * flight.share;
      return;
    }
    flight.view(dt, camera);
    runtime.viewHeading = flight.yaw;
  }

  /** The player is back in the body, wherever it waits. */
  private endFlight() {
    this.takingOff = false;
    this.home = null;
    if (!this.flight.on) return;
    this.flight.stop();
    this.simulation.returnToBody();
    this.simulation.publish(runtime);
  }

  private appearAt(home: Placed, dt: number, camera: PerspectiveCamera) {
    this.endFlight();
    this.rig.snap(home.heading);
    this.rig.update(dt, camera, runtime, this.simulation.vehicle);
    this.arrive();
  }

  private shift(step: 1 | -1) {
    const { vehicle, mode } = this.simulation;
    if (mode !== "car" || !vehicle.drivetrain.manual) return;
    const { mixer } = this.audio;
    if (vehicle.drivetrain.shiftBy(step, vehicle.speed)) mixer?.shift();
    else mixer?.refuse();
  }

  /** Pushes the few values React shows, only when they change. */
  private interface(dt: number) {
    const { simulation } = this;
    this.refusalTimer = simulation.mode === "car" ? this.refusalTimer - dt : 0;
    const { action } = simulation;
    this.restTimer = action === "exit" && Math.abs(simulation.vehicle.speed) < STOPPED ? this.restTimer + dt : 0;
    const offered = action === "enter" || this.restTimer > EXIT_HINT_AFTER ? action : null;
    const offer = offered === "exit" && simulation.vehicle.wading.drowned ? DROWNED_HINT : offered && HINTS[offered];
    const hint = this.refusalTimer > 0 ? REFUSALS[this.refusal] : offer;
    const { hint: shown, streetName } = useGame.getState();
    if (hint !== shown) useGame.setState({ hint });

    this.streetTimer -= dt;
    if (this.streetTimer > 0) return;
    this.streetTimer = STREET_INTERVAL;
    const [x, , z] = whereabouts();
    const reach = STREET_REACH + (this.flight.on ? STREET_VIEW * Math.max(0, runtime.drone.height) : 0);
    const name = simulation.streets.nearest(x, z, reach, "named") ? simulation.streets.hit.name : "";
    if (name !== streetName) useGame.setState({ streetName: name });
  }

  private mix(dt: number, playing: boolean, volume: number, timeOfDay: number) {
    const { mixer } = this.audio;
    const { flight } = this;
    const { vehicle, walker } = this.simulation;
    const knock = flight.on ? flight.knock * DRONE_WEIGHT : this.simulation.impact;
    this.simulation.impact = 0;
    this.knockTimer -= dt;
    if (!mixer) return;
    const { sound } = this;
    sound.playing = playing;
    sound.volume = volume;
    sound.driving = runtime.mode === "car";
    sound.voice = useGame.getState().carId;
    sound.engineOn = vehicle.drivetrain.running && !flight.on;
    sound.rpm = vehicle.drivetrain.rpm;
    sound.load = vehicle.drivetrain.load;
    sound.throttle = vehicle.throttle;
    sound.boost = vehicle.drivetrain.boost;
    sound.upshifting = vehicle.drivetrain.upshifting;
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
    if (knock > AUDIBLE_KNOCK && this.knockTimer <= 0) {
      mixer.collision(knock);
      this.knockTimer = KNOCK_INTERVAL;
    }
    if (runtime.mode !== "foot") return;
    if (walker.landing > 0) {
      mixer.landing(walker.landing);
      walker.landing = 0;
    }
    const { gait } = walker;
    if (gait !== "walk" && gait !== "run") {
      // The first step after standing still lands early.
      this.stride = STRIDE.walk * 0.7;
      return;
    }
    this.stride += walker.speed * dt;
    if (this.stride < STRIDE[gait]) return;
    this.stride = 0;
    if (walker.wade < SPLASH_DEPTH) return mixer.footstep(gait === "run");
    mixer.splash(0.05 + walker.speed * 0.03);
    this.splash.step(walker);
  }
}

let rapierReady: Promise<void> | null = null;

/** Those of all loaded cells. The objects of a cell last as long as it does: ParkedCars knows them by identity. */
function AllParked({ ground }: { ground: StaticWorld }) {
  const [parked, setParked] = useState<readonly { id: CellId; cars: readonly ParkedCar[] }[]>([]);
  useEffect(() => {
    const unsubscribe = cells.subscribe({
      // The simulation has been told first.
      arrive: ({ id }) => setParked((all) => [...all, { id, cars: ground.parkedIn(id) }]),
      leave: ({ id }) => setParked((all) => all.filter((other) => other.id !== id)),
    });
    return () => {
      unsubscribe();
      setParked([]);
    };
  }, [ground]);
  const cars = useMemo(() => parked.flatMap((cell) => cell.cars), [parked]);
  return <ParkedCars cars={cars} />;
}

export function Gameplay() {
  const canvas = useThree((state) => state.gl.domElement);
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    let created: Session | null = null;
    let cancelled = false;
    rapierReady ??= RAPIER.init();
    const start = requestCells([START_CELL]);
    Promise.all([rapierReady, start.ready])
      .then(() => {
        if (cancelled) return;
        created = new Session(canvas);
        setSession(created);
        // From here on the player's position keeps the cells around it.
        start.release();
      })
      .catch((cause: unknown) => useGame.setState({ error: cause instanceof Error ? cause.message : String(cause) }));
    return () => {
      cancelled = true;
      setSession(null);
      created?.dispose();
      start.release();
    };
  }, [canvas]);

  // Ahead of every other subscriber, so all of them see this frame's state.
  useFrame(({ camera, gl }, delta) => session?.frame(delta, camera as PerspectiveCamera, gl.toneMappingExposure), -1);

  if (!session) return null;
  return (
    <>
      <CarVisual state={runtime.car} />
      {session.online && <RivalCar state={session.online.car} />}
      {!onTrack && <PeerCars />}
      <CharacterVisual state={runtime.person} />
      {session.crowd && <Pedestrians crowd={session.crowd} />}
      <Driver car={runtime.car} />
      <AllParked ground={session.simulation.ground} />
      {!onTrack && <TrafficCars cars={session.simulation.trafficView} />}
      <primitive object={session.scenery} />
    </>
  );
}
