import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Quaternion, Vector3 } from "three";
import type { PerspectiveCamera } from "three";

import * as Engine from "@arraona/engine";
import { cellAt, type Placed, onTrack, profile, runtime, useGame } from "@arraona/shared";
import { onRestoreStreet, Flight, Simulation } from "@arraona/simulation";
import * as Actors from "~/entities/actors";
import { room, TrackClient, useRace } from "~/shared/network";
import { cells, groundHeight, requestCells, useCells, waterLevel, type CellRequest } from "~/shared/world";

import { audioFrame } from "../../audio/audio-frame";
import { GameAudio } from "../../audio/game-audio";
import { CityClient } from "../../city";
import { capture } from "../../frame-capture";
import { setStreet } from "../../stage";
import { createTraffic } from "../../traffic/traffic";
import { Input } from "../input";
import { Crowd } from "../pedestrians/crowd";
import { PeerBodies } from "../peer-bodies";
import { BenchmarkRoute, benchmarking } from "./benchmark-route";
import { playerCar } from "./car";
import { REFUSALS, START_CELL, openHeight, asMapCell, type Trip } from "./common";
import { onSignal } from "./events";
import { onInteraction } from "./feedback";
import { endFlight } from "./flight";
import { frame } from "./frame";
export class Session {
  readonly benchmark = benchmarking ? new BenchmarkRoute() : null;
  readonly online = room && !benchmarking ? new TrackClient() : null;
  readonly city = onTrack || benchmarking ? null : new CityClient();
  readonly peerBodies: PeerBodies | null;
  readonly simulation: Simulation;
  readonly crowd = onTrack ? null : new Crowd();
  /** Everything the session itself draws. */
  readonly scenery = new Group();
  skids = new Engine.SkidMarks();
  smoke = new Engine.TyreSmoke();
  splash = new Engine.Splash();
  /** Whoever the player moves was in the water in the last frame. */
  wet = false;
  photo: ((camera: PerspectiveCamera) => void) | null = null;
  flames = new Engine.ExhaustFlames();
  readonly markers: Engine.EventMarkers;
  readonly traffic = onTrack ? undefined : createTraffic();
  readonly input: Input;
  readonly rig: Engine.CameraRig;
  readonly flight: Flight;
  /** The drone is about to take off, once the car has stopped. */
  takingOff = false;
  /** Where the player's body waits, while the view is to appear there without flying. */
  home: Placed | null = null;
  readonly audio = new GameAudio();
  readonly sound;
  /** Seconds played; marks and smoke stand still while paused. */
  clock = 0;
  wasPlaying = false;
  restTimer = 0;
  thud = 0;
  streetTimer = 0;
  refusal: keyof typeof REFUSALS = "blocked";
  refusalTimer = 0;
  stride = 0;
  knockTimer = 0;

  disposed = false;
  /** Those of the car on screen, as the camera last got them. */
  fittings: Actors.CarFittings;
  trip: Trip | null = null;
  /** Keeps the cells of the course while an event is on. */
  course: CellRequest | null = null;
  readonly unsubscribe: () => void;
  readonly unrestore: () => void;
  readonly turn = new Quaternion();
  readonly outlet = new Vector3();
  readonly jet = new Vector3();

  constructor(public canvas: HTMLCanvasElement) {
    const centre = cells.loaded.get(START_CELL);
    const start = centre?.physics.start;
    if (!start) throw new Error(`Cell ${START_CELL} has nowhere to start`);
    const spec = playerCar();
    this.sound = audioFrame(spec.engine);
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
    this.simulation.onSignal = (signal) => onSignal(this, signal);
    this.simulation.onLeave = (done) => onInteraction(this, done);
    const crowd = this.crowd;
    if (crowd) this.simulation.onVehicles = (vehicle, cars) => crowd.collide(this.simulation.physics, vehicle, cars);
    this.markers = new Engine.EventMarkers((x, z) => groundHeight(x, z, Infinity));
    this.scenery.add(this.skids.mesh, this.smoke.mesh, this.splash.mesh, this.flames.mesh, this.markers.group);
    this.input = new Input(canvas);
    this.fittings = Actors.usePlayerFittings.getState().fittings;
    this.rig = new Engine.CameraRig(RAPIER, this.simulation.physics, spec.size, this.fittings);
    this.rig.snap(start.heading);
    this.flight = new Flight(RAPIER, this.simulation.physics, this.simulation.ground, openHeight, runtime.drone);
    this.simulation.publish(runtime);

    window.__arraona = {
      ...this.benchmark?.api,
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
        endFlight(this);
        this.simulation.teleport(x, z, heading);
        this.simulation.publish(runtime);
        this.rig.snap(heading);
        request.release();
      },
      state: () => this.snapshot(),
      input: (partial, seconds) => this.input.play(partial, seconds),
    };
  }

  bindCanvas(canvas: HTMLCanvasElement) {
    if (canvas === this.canvas) return;
    // A replacement context cannot consume the previous backend's shader materials.
    this.scenery.remove(this.skids.mesh, this.smoke.mesh, this.splash.mesh, this.flames.mesh);
    this.releaseEffects();
    this.skids = new Engine.SkidMarks();
    this.smoke = new Engine.TyreSmoke();
    this.splash = new Engine.Splash();
    this.flames = new Engine.ExhaustFlames();
    this.scenery.add(this.skids.mesh, this.smoke.mesh, this.splash.mesh, this.flames.mesh);
    this.canvas = canvas;
    this.input.bindCanvas(canvas);
  }

  snapshot() {
    const { phase, hint, streetName } = useGame.getState();
    const online = this.city
      ? useRace.getState()
      : this.online && { ...useRace.getState(), position: this.online.car.position };
    return structuredClone({
      ...runtime,
      carModel: Actors.usePlayerFittings.getState().model,
      phase,
      hint,
      streetName,
      online,
      profile,
      pedestrians: this.crowd?.people ?? [],
    });
  }

  private releaseEffects() {
    this.skids.dispose();
    this.smoke.dispose();
    this.splash.dispose();
    this.flames.dispose();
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
    this.releaseEffects();
    this.markers.dispose();
    setStreet(null);
    this.simulation.dispose();
    this.traffic?.dispose();
  }

  frame(delta: number, camera: PerspectiveCamera, exposure: number) {
    frame(this, delta, camera, exposure);
  }

  sprintId: string | null = null;
}
