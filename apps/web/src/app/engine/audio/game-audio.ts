import { EngineVoice } from "@arraona/engine-audio";
import { type CarDynamics, useGame } from "@arraona/shared";
import type { HitMaterial } from "@arraona/simulation";
import { live } from "~/shared/navigation";
import { radio } from "~/shared/radio";

import { Ambience } from "./ambience";
import { Collisions } from "./collisions";
import { EngineSounds } from "./engine-sounds";
import { AudioGraph } from "./graph";
import { RaceCues } from "./race-cues";

/** What the mixer needs to know each frame. */
export interface AudioFrame {
  playing: boolean;
  volume: number;
  driving: boolean;
  voice: string;
  synthesis: CarDynamics["engine"]["synthesis"];
  turbos: CarDynamics["engine"]["turbos"];
  release: CarDynamics["engine"]["release"];
  engineOn: boolean;
  rpm: number;
  load: number;
  throttle: number;
  /** Gauge pressure of the turbos, bar. */
  boost: number;
  compressors: readonly number[];
  /** The gearbox is changing up. */
  upshifting: boolean;
  /** m/s */
  speed: number;
  squeal: number;
  /** Tyres digging into loose ground, 0-1. */
  scrabble: number;
  /** Bumps of the surface: strength 0-1 and rate in Hz. */
  rumble: number;
  rumbleRate: number;
  /** Water that rushes past the car, 0-1. */
  wash: number;
  /** Of the camera drone, m/s, and how hard its rotors work, 0-1. 0 while it does not fly. */
  airspeed: number;
  rotors: number;
  /** Local solar hours; birds sing by day. */
  timeOfDay: number;
}

const UNDER_VOICE = { world: 0.55, radio: 0.22 };
const HUSH_TIME = 250;

/** Synthesised game audio, including offline contexts. */
export class Mixer {
  private readonly graph: AudioGraph;
  private readonly engineSounds: EngineSounds;
  private readonly ambience: Ambience;
  private readonly collisions: Collisions;
  private readonly cues: RaceCues;
  readonly radio: GainNode;

  /** function Object() { [native code] } */
  constructor(context: BaseAudioContext, createVoice: (gain: GainNode) => EngineVoice) {
    this.graph = new AudioGraph(context, createVoice);
    this.radio = this.graph.radio;
    this.engineSounds = new EngineSounds(this.graph);
    this.ambience = new Ambience(this.graph);
    this.collisions = new Collisions(this.graph);
    this.cues = new RaceCues(this.graph);
  }

  /** Clear turbo and exhaust tails when switching cars. */
  changeCar() {
    this.engineSounds.changeCar();
  }

  /** Play the exhaust transient at the requested strength. */
  backfire(strength: number) {
    this.engineSounds.backfire(strength);
  }

  /** Match the footfall to walking or running. */
  footstep(running: boolean) {
    this.collisions.footstep(running);
  }

  /** Scale the water impact with entry strength. */
  splash(strength: number) {
    this.collisions.splash(strength);
  }

  /** Use vertical speed to set landing impact. */
  landing(speed: number) {
    this.collisions.landing(speed);
  }

  /** Play the impact for the relative collision speed. */
  collision(speed: number) {
    this.collisions.collision(speed);
  }
  readonly breaking = (material: HitMaterial, energy: number) => this.collisions.breaking(material, energy);

  /** Combine the latch and the delayed door thud. */
  door() {
    this.cues.door();
  }

  /** Play the cranking sequence. */
  starter() {
    this.cues.starter();
  }

  /** Both indicators share one flasher relay. */
  indicator(on: boolean) {
    this.cues.indicator(on);
  }

  /** Play the gear engagement transient. */
  shift() {
    this.cues.shift();
  }

  /** Signal a rejected interaction. */
  refuse() {
    this.cues.refuse();
  }

  /** Mark one countdown step. */
  countdownTick() {
    this.cues.countdownTick();
  }

  /** Signal the start of the race. */
  go() {
    this.cues.go();
  }

  /** Confirm a checkpoint crossing. */
  checkpoint() {
    this.cues.checkpoint();
  }

  /** Mark a completed lap. */
  lap() {
    this.cues.lap();
  }

  /** Play the finish cue. */
  finish() {
    this.cues.finish();
  }

  /** Fade the master bus without stopping audio sources. */
  hush() {
    this.graph.master.gain.setTargetAtTime(0, this.graph.context.currentTime, 0.05);
  }

  /** Apply volume and navigation ducking before updating continuous sounds. */
  update(frame: AudioFrame) {
    const now = this.graph.context.currentTime;
    const { playing } = frame;
    // Loudness is roughly the square of the slider.
    this.graph.master.gain.setTargetAtTime(
      playing ? frame.volume * frame.volume * 0.95 : 0,
      now,
      playing ? 0.12 : 0.05,
    );
    if (!playing) return;
    const { speaking } = live;
    const swell = speaking ? 0.06 : 0.3;
    this.graph.world.gain.setTargetAtTime(speaking ? UNDER_VOICE.world : 1, now, swell);
    this.graph.radio.gain.setTargetAtTime(speaking ? UNDER_VOICE.radio : 1, now, swell);

    this.engineSounds.updateEngine(frame, now, speaking);
    this.ambience.updateAmbience(frame, now);
  }
}

/** Creates the audio context on the first user gesture, as browsers require, and owns it from then on. */
export class GameAudio {
  /** Null until the player has interacted and the synth is ready. */
  mixer: Mixer | null = null;
  private context: AudioContext | null = null;
  private readonly abort = new AbortController();
  private sleep = 0;
  /** Not left to the frame loop, which stands still in a hidden tab. */
  private readonly unsubscribe = useGame.subscribe(({ phase }, before) => {
    if (phase !== before.phase) this.follow();
  });

  /** function Object() { [native code] } */
  constructor() {
    const { signal } = this.abort;
    for (const gesture of ["pointerdown", "keydown", "padpress"]) {
      window.addEventListener(gesture, () => void this.unlock(), { signal, capture: true });
    }
  }

  private async unlock() {
    if (this.context) return this.follow();
    const context = new AudioContext({ latencyHint: "interactive" });
    this.context = context;
    const createVoice = await EngineVoice.prepare(context);
    if (this.abort.signal.aborted) return;
    this.mixer = new Mixer(context, createVoice);
    radio.attach(context, this.mixer.radio);
    this.follow();
  }

  /** Sound runs only during play. A suspended context does no work at all. */
  private follow() {
    clearTimeout(this.sleep);
    if (useGame.getState().phase === "playing") {
      if (this.context?.state === "suspended") void this.context.resume();
      return;
    }
    this.mixer?.hush();
    this.sleep = window.setTimeout(() => void this.context?.suspend(), HUSH_TIME);
  }

  /** Detach listeners and close the audio context. */
  dispose() {
    this.abort.abort();
    this.unsubscribe();
    clearTimeout(this.sleep);
    radio.detach();
    this.mixer = null;
    void this.context?.close();
  }
}
