import type { CarId } from "../contracts";
import { live } from "../nav/live";
import type { HitMaterial } from "../player/hits";
import { radio } from "../radio/player";
import { useGame } from "../state";

/** What the mixer needs to know each frame. */
export interface AudioFrame {
  playing: boolean;
  volume: number;
  driving: boolean;
  /** Built-in car whose engine is heard. */
  voice: CarId;
  engineOn: boolean;
  rpm: number;
  load: number;
  throttle: number;
  /** Gauge pressure of the turbos, bar. */
  boost: number;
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

interface EngineVoice {
  processor: string;
  /** Cut-off of the low-pass, Hz: closed throttle at rest, what the load adds, and what each rpm does. */
  tone: readonly [base: number, load: number, rpm: number];
  /** Level: always, at idle, with load and with revs. */
  level: readonly [base: number, idle: number, load: number, revs: number];
}

const VOICES: Record<CarId, EngineVoice> = {
  // Idle needs help: most of its energy lies below what small speakers reproduce.
  vallesa: { processor: "engine", tone: [700, 1500, 0.22], level: [0.24, 0.85, 0.16, 0.08] },
  garbi: { processor: "straight-six", tone: [650, 1900, 0.55], level: [0.3, 0.5, 0.2, 0.06] },
};

/** Boost worth hearing when the throttle shuts on it, bar. */
const BLOW_OFF = 0.25;
/** An upshift lets off this share of what lifting the foot does. */
const SHIFT_PUFF = 0.4;

/** Blades passing by at rest, Hz, of motors that never quite agree. */
const ROTORS = [148, 151.5, 297] as const;
/** For the rotors to fade out, seconds. */
const ROTORS_STOP = 0.7;

interface Loop {
  gain: GainNode;
  filter: BiquadFilterNode;
}

const random = (low: number, high: number) => low + Math.random() * (high - low);

/** What is left of each sound while the voice of the route speaks. */
const UNDER_VOICE = { engine: 0.4, world: 0.55, radio: 0.22 };
/** For the sound to fade out before everything stops, milliseconds. */
const HUSH_TIME = 250;

function noiseBuffer(context: BaseAudioContext, seconds: number, brown: boolean): AudioBuffer {
  const length = Math.round(seconds * context.sampleRate);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = brown ? last * 3.4 : white;
  }
  // Fold the end into the start so the loop has no click.
  const fade = Math.min(4096, length >> 2);
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    data[i] = data[i]! * Math.sqrt(t) + data[length - fade + i]! * Math.sqrt(1 - t);
  }
  return buffer;
}

/** The whole sound of the game, synthesised. Works on any context, so it can also render offline. */
export class Mixer {
  private readonly master: GainNode;
  private readonly world: GainNode;
  private readonly white: AudioBuffer;
  private readonly brown: AudioBuffer;
  private engine: AudioWorkletNode | null = null;
  private voice: CarId | null = null;
  private readonly whistle: OscillatorNode;
  private readonly whistleGain: GainNode;
  private readonly intake: Loop;
  /** Boost a moment ago: it is gone by the time the throttle has closed. */
  private heldBoost = 0;
  private closed = true;
  private readonly engineGain: GainNode;
  private readonly engineTone: BiquadFilterNode;
  private readonly squeal: Loop;
  private readonly squealTone: OscillatorNode;
  private readonly wind: Loop;
  /** Only while the drone flies. */
  private rotors: { tones: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private readonly road: Loop;
  private readonly city: Loop;
  private readonly gravel: Loop;
  private readonly wash: Loop;
  private readonly bumps: Loop;
  private readonly bumpBeat: OscillatorNode;
  private readonly bumpDepth: GainNode;
  private nextCar: number;
  private nextBird: number;

  /** Where the car radio comes in. */
  readonly radio: GainNode;

  /** `engine.worklet.js` has to be loaded into the context first. */
  constructor(private readonly context: BaseAudioContext) {
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.2;
    // The compressor adds make-up gain; this rounds off what still pokes over full scale.
    const ceiling = context.createWaveShaper();
    const curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / 512 - 1) * 2) / 1.6) * 0.95;
    ceiling.curve = curve;
    const headroom = context.createGain();
    headroom.gain.value = 0.75;
    limiter.connect(headroom).connect(ceiling).connect(context.destination);
    this.master = context.createGain();
    this.master.gain.value = 0;
    this.master.connect(limiter);
    this.world = context.createGain();
    this.world.connect(this.master);
    this.radio = context.createGain();
    this.radio.connect(this.master);

    this.white = noiseBuffer(context, 2.3, false);
    this.brown = noiseBuffer(context, 5.1, true);

    this.engineTone = context.createBiquadFilter();
    this.engineTone.type = "lowpass";
    this.engineTone.frequency.value = 1400;
    this.engineGain = context.createGain();
    this.engineGain.gain.value = 0;
    this.engineTone.connect(this.engineGain).connect(this.master);
    this.whistle = context.createOscillator();
    this.whistle.frequency.value = 3000;
    this.whistleGain = context.createGain();
    this.whistleGain.gain.value = 0;
    this.whistle.connect(this.whistleGain).connect(this.master);
    this.whistle.start();
    this.intake = this.loop(this.white, "bandpass", 3000, 1.6);

    this.squeal = this.loop(this.white, "bandpass", 1050, 5);
    // Rubber sings: a rough tone under the hiss, frequency-modulated by noise.
    this.squealTone = context.createOscillator();
    this.squealTone.type = "sawtooth";
    this.squealTone.frequency.value = 780;
    const waver = context.createBufferSource();
    waver.buffer = this.brown;
    waver.loop = true;
    const waverDepth = context.createGain();
    waverDepth.gain.value = 260;
    waver.connect(waverDepth).connect(this.squealTone.frequency);
    waver.start();
    const toneLevel = context.createGain();
    toneLevel.gain.value = 0.3;
    this.squealTone.connect(toneLevel).connect(this.squeal.filter);
    this.squealTone.start();

    this.wind = this.loop(this.white, "bandpass", 500, 0.5);
    this.road = this.loop(this.brown, "lowpass", 260, 0.6);
    this.city = this.loop(this.brown, "lowpass", 420, 0.3);
    this.gravel = this.loop(this.white, "bandpass", 1500, 0.7);
    this.wash = this.loop(this.white, "bandpass", 620, 0.5);
    this.bumps = this.loop(this.brown, "lowpass", 340, 0.9);
    // Setts and tiles hit the tyre one by one: the roar beats at the rate the wheel meets them.
    this.bumpBeat = context.createOscillator();
    this.bumpDepth = context.createGain();
    this.bumpDepth.gain.value = 0;
    this.bumpBeat.connect(this.bumpDepth).connect(this.bumps.gain.gain);
    this.bumpBeat.start();
    this.nextCar = context.currentTime + 3;
    this.nextBird = context.currentTime + 1.5;
  }

  private loop(buffer: AudioBuffer, type: BiquadFilterType, frequency: number, q: number): Loop {
    const { context } = this;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(this.world);
    source.start(0, Math.random() * buffer.duration);
    return { gain, filter };
  }

  /** Puts the engine of another car under the bonnet. */
  private fit(voice: CarId) {
    this.voice = voice;
    this.engine?.disconnect();
    this.engine = new AudioWorkletNode(this.context, VOICES[voice].processor, {
      numberOfInputs: 0,
      outputChannelCount: [1],
    });
    this.engine.connect(this.engineTone);
  }

  private turbo(now: number, { boost, throttle, upshifting, engineOn }: AudioFrame) {
    const pressure = engineOn ? boost : 0;
    this.whistle.frequency.setTargetAtTime(2500 + 4300 * Math.sqrt(pressure), now, 0.05);
    this.whistleGain.gain.setTargetAtTime(0.036 * pressure ** 1.5, now, 0.05);
    this.intake.filter.frequency.setTargetAtTime(2200 + 3000 * pressure, now, 0.05);
    this.intake.gain.gain.setTargetAtTime(0.11 * pressure, now, 0.05);
    const closed = throttle < 0.2 || upshifting;
    if (closed && !this.closed && this.heldBoost > BLOW_OFF)
      this.blowOff(this.heldBoost * (upshifting ? SHIFT_PUFF : 1));
    this.closed = closed;
    this.heldBoost = Math.max(pressure, this.heldBoost * 0.97);
  }

  private hum(now: number, work: number) {
    const { context, rotors } = this;
    if (work === 0) {
      if (!rotors) return;
      rotors.gain.gain.setTargetAtTime(0, now, ROTORS_STOP / 5);
      for (const tone of rotors.tones) tone.stop(now + ROTORS_STOP);
      this.rotors = null;
      return;
    }
    if (!rotors) {
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      const gain = context.createGain();
      gain.gain.value = 0;
      filter.connect(gain).connect(this.world);
      const tones = ROTORS.map(() => {
        const tone = context.createOscillator();
        tone.type = "triangle";
        tone.connect(filter);
        tone.start();
        return tone;
      });
      this.rotors = { tones, filter, gain };
      return;
    }
    rotors.tones.forEach((tone, i) => tone.frequency.setTargetAtTime(ROTORS[i]! * (0.85 + 0.4 * work), now, 0.12));
    rotors.filter.frequency.setTargetAtTime(420 + 900 * work, now, 0.12);
    rotors.gain.gain.setTargetAtTime(0.02 + 0.05 * work, now, 0.25);
  }

  /** The valve opens and the pressure rushes out, fluttering as it runs low. */
  private blowOff(pressure: number) {
    const { context } = this;
    const start = context.currentTime;
    const length = 0.22 + 0.3 * pressure;
    const source = context.createBufferSource();
    source.buffer = this.white;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(5200, start);
    filter.frequency.exponentialRampToValueAtTime(1300, start + length);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.95 * pressure, start + 0.018);
    gain.gain.linearRampToValueAtTime(0.4 * pressure, start + length * 0.55);
    gain.gain.linearRampToValueAtTime(0, start + length);
    const flutter = context.createOscillator();
    flutter.frequency.value = 27;
    const depth = context.createGain();
    depth.gain.setValueAtTime(0, start);
    depth.gain.linearRampToValueAtTime(0.16 * pressure, start + length * 0.5);
    depth.gain.linearRampToValueAtTime(0, start + length);
    flutter.connect(depth).connect(gain.gain);
    source.connect(filter).connect(gain).connect(this.world);
    source.start(start, Math.random());
    source.stop(start + length);
    flutter.start(start);
    flutter.stop(start + length);
  }

  /** One pop of the exhaust, strength 0-1. */
  backfire(strength: number) {
    const now = this.context.currentTime;
    const pop = this.engine?.parameters.get("pop");
    pop?.setValueAtTime(strength, now);
    pop?.setValueAtTime(0, now + 0.01);
    if (strength < 0.25) return;
    this.burst("bandpass", random(380, 620), 0.7, 2.5 * strength, 0.001, 0.045 + 0.07 * strength);
    this.thump(random(150, 190), 58, 1.3 * strength, 0.07 + 0.06 * strength);
    // The housefronts answer a real bang.
    if (strength > 0.6) this.burst("lowpass", 1100, 0.5, 0.16 * strength, 0.012, 0.28, 0.07);
  }

  hush() {
    this.master.gain.setTargetAtTime(0, this.context.currentTime, 0.05);
  }

  update(frame: AudioFrame) {
    const now = this.context.currentTime;
    const { playing, driving } = frame;
    // Loudness is roughly the square of the slider.
    this.master.gain.setTargetAtTime(playing ? frame.volume * frame.volume * 0.95 : 0, now, playing ? 0.12 : 0.05);
    if (!playing) return;
    const speed = Math.abs(frame.speed);
    const { speaking } = live;
    const swell = speaking ? 0.06 : 0.3;
    this.world.gain.setTargetAtTime(speaking ? UNDER_VOICE.world : 1, now, swell);
    this.radio.gain.setTargetAtTime(speaking ? UNDER_VOICE.radio : 1, now, swell);

    if (frame.voice !== this.voice) this.fit(frame.voice);
    const { tone, level } = VOICES[frame.voice];
    const { rpm } = frame;
    // A turbo engine is cut for an instant when it changes up.
    const load = frame.upshifting && frame.boost > 0 ? 0 : frame.load;
    this.engine?.parameters.get("rpm")?.setTargetAtTime(rpm, now, 0.02);
    this.engine?.parameters.get("load")?.setTargetAtTime(load, now, load < frame.load ? 0.01 : 0.04);
    this.engineTone.frequency.setTargetAtTime(tone[0] + tone[1] * load + tone[2] * rpm, now, 0.06);
    const idling = Math.max(0, 1 - rpm / 2000);
    const loud = level[0] + level[1] * idling + level[2] * load + level[3] * (rpm / 6500);
    const engine = frame.engineOn ? loud * (speaking ? UNDER_VOICE.engine : 1) : 0;
    this.engineGain.gain.setTargetAtTime(engine, now, frame.engineOn ? 0.05 : 0.18);
    this.turbo(now, frame);

    this.squeal.gain.gain.setTargetAtTime(frame.squeal * 2.1, now, frame.squeal > 0.05 ? 0.04 : 0.09);
    this.squeal.filter.frequency.setTargetAtTime(880 + frame.squeal * 420, now, 0.08);
    this.squealTone.frequency.setTargetAtTime(700 + frame.squeal * 190, now, 0.08);

    this.hum(now, frame.rotors);
    const rush = driving ? Math.min(1, speed / 46) : frame.rotors > 0 ? Math.min(1, frame.airspeed / 60) : 0;
    this.wind.gain.gain.setTargetAtTime(rush * rush * 0.34, now, 0.15);
    this.wind.filter.frequency.setTargetAtTime(320 + rush * 900, now, 0.2);
    this.road.gain.gain.setTargetAtTime(driving ? Math.min(1, speed / 25) * 0.5 : 0, now, 0.12);
    this.gravel.gain.gain.setTargetAtTime(frame.scrabble * 0.75, now, 0.05);
    this.wash.gain.gain.setTargetAtTime(frame.wash * 0.6, now, 0.1);
    this.wash.filter.frequency.setTargetAtTime(420 + frame.wash * 700, now, 0.15);
    const bumps = driving ? frame.rumble * 0.95 : 0;
    this.bumps.gain.gain.setTargetAtTime(bumps, now, 0.05);
    this.bumpDepth.gain.setTargetAtTime(bumps * 0.8, now, 0.05);
    this.bumpBeat.frequency.setTargetAtTime(frame.rumbleRate, now, 0.05);
    // The cabin shuts most of the street out.
    this.city.gain.gain.setTargetAtTime(driving ? 0.05 : 0.13, now, 0.4);

    if (now > this.nextCar) {
      this.passingCar(now, driving ? 0.012 : 0.035);
      this.nextCar = now + random(7, 19);
    }
    if (now > this.nextBird) {
      const daylight = frame.timeOfDay > 6.5 && frame.timeOfDay < 20.5;
      if (daylight && !driving) this.sparrow(now);
      this.nextBird = now + random(2.5, 11);
    }
  }

  /** A burst of filtered noise with an exponential tail. */
  private burst(
    type: BiquadFilterType,
    frequency: number,
    q: number,
    level: number,
    attack: number,
    decay: number,
    delay = 0,
  ) {
    const { context } = this;
    const start = context.currentTime + delay;
    const source = context.createBufferSource();
    source.buffer = this.white;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + attack);
    gain.gain.exponentialRampToValueAtTime(level * 0.001, start + attack + decay);
    source.connect(filter).connect(gain).connect(this.world);
    source.start(start, Math.random() * 2);
    source.stop(start + attack + decay + 0.02);
  }

  /** A falling sine: the body of any thud. */
  private thump(from: number, to: number, level: number, decay: number, delay = 0) {
    const { context } = this;
    const start = context.currentTime + delay;
    const tone = context.createOscillator();
    tone.frequency.setValueAtTime(from, start);
    tone.frequency.exponentialRampToValueAtTime(to, start + decay);
    const gain = context.createGain();
    gain.gain.setValueAtTime(level, start);
    gain.gain.exponentialRampToValueAtTime(level * 0.001, start + decay);
    tone.connect(gain).connect(this.world);
    tone.start(start);
    tone.stop(start + decay + 0.02);
  }

  footstep(running: boolean) {
    const level = (running ? 0.5 : 0.32) * random(0.8, 1.15);
    this.thump(running ? 105 : 90, 52, level * 0.9, 0.07);
    this.burst("bandpass", random(850, 1250), 0.8, level * 0.55, 0.003, running ? 0.06 : 0.05);
    // Heel first, then the sole.
    this.burst("bandpass", random(2100, 2900), 0.7, level * 0.2, 0.006, 0.05, running ? 0.018 : 0.045);
  }

  /** Something meets water, from a foot, near 0, to a car at full speed, 1. */
  splash(strength: number) {
    this.burst("lowpass", 420 + 500 * strength, 0.6, 0.35 + 0.9 * strength, 0.012, 0.12 + 0.6 * strength);
    this.burst("bandpass", random(1100, 1700), 0.6, 0.12 + 0.6 * strength, 0.03, 0.16 + 0.9 * strength, 0.02);
    for (let i = 0; i < 3 + 6 * strength; i++) {
      const pitch = random(500, 1500);
      this.thump(pitch, pitch * 1.7, random(0.01, 0.035), random(0.03, 0.07), 0.1 + random(0, 0.25 + 0.7 * strength));
    }
  }

  landing(speed: number) {
    const level = Math.min(0.5, speed * 0.1);
    this.thump(95, 42, level, 0.13);
    this.burst("bandpass", 750, 0.7, level * 0.6, 0.003, 0.1);
  }

  /** `speed`: velocity lost in the knock, m/s. */
  collision(speed: number) {
    const force = Math.min(1, speed / 12);
    this.thump(120 - 45 * force, 34, 0.35 + 0.6 * force, 0.16 + 0.2 * force);
    this.burst("lowpass", 420 + 500 * force, 0.7, 0.3 + 0.5 * force, 0.002, 0.14 + 0.16 * force);
    if (force < 0.2) return;
    this.burst("bandpass", 1700, 1.2, 0.5 * force, 0.002, 0.2 + 0.25 * force);
    this.burst("highpass", 3600, 0.7, 0.16 * force, 0.004, 0.5 * force, 0.04);
  }

  /** A body that rings when it is struck: partials that die the sooner the higher they are. */
  private ring(pitch: number, partials: readonly number[], level: number, decay: number, delay = 0) {
    for (let k = 0; k < partials.length; k++) {
      const tone = pitch * partials[k]!;
      this.thump(tone, tone * 0.985, level / (1 + k * 0.8), decay / (1 + k * 0.45), delay);
    }
  }

  /** Something in the street gives way under `energy` joules. */
  readonly breaking = (material: HitMaterial, energy: number) => {
    const force = Math.min(1, Math.sqrt(energy / 150_000));
    const level = 0.25 + 0.75 * force;
    switch (material) {
      case "steel":
        // The post rings, and a moment later it is on the ground.
        this.ring(random(170, 205), TUBE, 0.24 * level, 0.9);
        this.burst("bandpass", 2600, 1.4, 0.5 * level, 0.001, 0.12);
        this.ring(random(230, 270), TUBE, 0.13 * level, 0.6, random(0.7, 0.95));
        this.burst("bandpass", 1500, 1, 0.24 * level, 0.002, 0.16, 0.8);
        break;
      case "iron":
        this.ring(random(300, 370), IRON, 0.3 * level, 0.4);
        this.burst("lowpass", 900, 0.8, 0.5 * level, 0.001, 0.12);
        this.ring(random(410, 480), IRON, 0.1 * level, 0.25, random(0.25, 0.4));
        break;
      case "wood":
      case "tree":
        for (let k = 0; k < 7; k++) {
          this.burst(
            "bandpass",
            random(650, 2400),
            2.5,
            random(0.25, 0.6) * level,
            0.001,
            random(0.03, 0.09),
            k === 0 ? 0 : random(0.01, 0.32),
          );
        }
        this.thump(material === "tree" ? 85 : 140, 45, 0.5 * level, 0.22);
        if (material === "tree") this.burst("highpass", 3800, 0.5, 0.2 * level, 0.18, 1.1, 0.15);
        break;
      case "concrete":
      case "masonry":
      case "soil":
        this.thump(80, 32, 0.8 * level, 0.3);
        this.burst("lowpass", 700, 0.7, 0.8 * level, 0.002, 0.3);
        for (let k = 0; k < 6; k++)
          this.burst("bandpass", random(500, 1300), 1.6, random(0.1, 0.3) * level, 0.002, 0.07, random(0.08, 0.6));
        break;
      case "plastic":
        this.thump(105, 60, 0.85 * level, 0.28);
        this.burst("bandpass", 380, 1.8, 0.9 * level, 0.002, 0.2);
        this.burst("bandpass", 1100, 1.2, 0.25 * level, 0.002, 0.12, 0.05);
        break;
      case "glass":
        this.burst("highpass", 4200, 0.6, 0.6, 0.001, 0.4);
        for (let k = 0; k < 14; k++)
          this.ring(random(2400, 6800), GLASS, random(0.015, 0.05), random(0.06, 0.2), random(0.01, 0.75));
        break;
      case "car":
        break;
    }
  };

  door() {
    this.burst("bandpass", 2300, 3, 0.12, 0.002, 0.03);
    this.thump(130, 58, 0.4, 0.12, 0.05);
    this.burst("lowpass", 620, 0.8, 0.3, 0.002, 0.09, 0.05);
  }

  starter() {
    for (let i = 0; i < 5; i++) this.burst("bandpass", 520 + (i % 2) * 90, 2.2, 1.1, 0.02, 0.09, 0.16 + i * 0.085);
  }

  shift() {
    this.burst("bandpass", 1900, 2.2, 0.16, 0.002, 0.03);
    this.thump(150, 80, 0.16, 0.06, 0.03);
  }

  /** The gearbox said no. */
  refuse() {
    this.burst("bandpass", 950, 6, 0.3, 0.004, 0.09);
  }

  /** A struck wooden bar: a sine and its fourth harmonic, dying at different speeds. */
  private bar(pitch: number, level: number, delay = 0) {
    this.thump(pitch, pitch * 0.997, level, 0.5, delay);
    this.thump(pitch * 3.98, pitch * 3.96, level * 0.3, 0.12, delay);
  }

  countdownTick() {
    this.bar(392, 0.45);
  }

  go() {
    this.bar(784, 0.5);
    this.bar(1175, 0.3, 0.03);
  }

  checkpoint() {
    this.bar(659, 0.42);
    this.bar(880, 0.42, 0.08);
  }

  lap() {
    this.bar(587, 0.42);
    this.bar(740, 0.42, 0.08);
    this.bar(988, 0.44, 0.16);
  }

  finish() {
    const tune = [523, 659, 784, 1047, 784, 1047];
    for (let i = 0; i < tune.length; i++) this.bar(tune[i]!, 0.42, i * 0.115);
  }

  private passingCar(now: number, level: number) {
    const { context } = this;
    const duration = random(4, 8);
    const source = context.createBufferSource();
    source.buffer = this.brown;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 0.6;
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.linearRampToValueAtTime(620, now + duration / 2);
    filter.frequency.linearRampToValueAtTime(230, now + duration);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level * 3, now + duration * 0.48);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    const pan = context.createStereoPanner();
    const side = Math.random() < 0.5 ? -0.8 : 0.8;
    pan.pan.setValueAtTime(side, now);
    pan.pan.linearRampToValueAtTime(-side, now + duration);
    source.connect(filter).connect(gain).connect(pan).connect(this.world);
    source.start(now, Math.random() * 4);
    source.stop(now + duration);
  }

  private sparrow(now: number) {
    const { context } = this;
    const pan = context.createStereoPanner();
    pan.pan.value = random(-0.8, 0.8);
    pan.connect(this.world);
    const level = random(0.008, 0.022);
    let at = now;
    for (let left = Math.floor(random(2, 6)); left > 0; left--) {
      const pitch = random(3300, 4600);
      const length = random(0.05, 0.11);
      const tone = context.createOscillator();
      tone.frequency.setValueAtTime(pitch * 1.25, at);
      tone.frequency.exponentialRampToValueAtTime(pitch * 0.85, at + length * 0.6);
      tone.frequency.exponentialRampToValueAtTime(pitch, at + length);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(level, at + length * 0.25);
      gain.gain.linearRampToValueAtTime(0, at + length);
      tone.connect(gain).connect(pan);
      tone.start(at);
      tone.stop(at + length);
      at += length + random(0.05, 0.16);
    }
  }
}

/** Partials of a struck post, of a lump of cast iron and of a splinter of glass. */
const TUBE = [1, 2.76, 5.4, 8.93] as const;
const IRON = [1, 1.62, 2.41, 3.7] as const;
const GLASS = [1, 1.53] as const;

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
    await context.audioWorklet.addModule(new URL("./engine.worklet.js", import.meta.url));
    if (this.abort.signal.aborted) return;
    this.mixer = new Mixer(context);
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

  dispose() {
    this.abort.abort();
    this.unsubscribe();
    clearTimeout(this.sleep);
    radio.detach();
    this.mixer = null;
    void this.context?.close();
  }
}
