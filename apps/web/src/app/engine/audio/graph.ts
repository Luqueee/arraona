import type { EngineVoice } from "@arraona/engine-audio";

interface Loop {
  gain: GainNode;
  filter: BiquadFilterNode;
}

export const random = (low: number, high: number) => low + Math.random() * (high - low);

export function noiseBuffer(context: BaseAudioContext, seconds: number, brown: boolean): AudioBuffer {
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

/** Shared audio graph and sound primitives. */
export class AudioGraph {
  readonly master: GainNode;
  readonly world: GainNode;
  engineEffects: GainNode;
  readonly white: AudioBuffer;
  readonly brown: AudioBuffer;
  readonly engine: EngineVoice;
  readonly whistle: OscillatorNode;
  readonly whistleGain: GainNode;
  readonly intake: Loop;
  readonly engineGain: GainNode;
  readonly squeal: Loop;
  readonly squealTone: OscillatorNode;
  readonly wind: Loop;
  readonly road: Loop;
  readonly city: Loop;
  readonly gravel: Loop;
  readonly wash: Loop;
  readonly bumps: Loop;
  readonly bumpBeat: OscillatorNode;
  readonly bumpDepth: GainNode;

  /** Where the car radio comes in. */
  readonly radio: GainNode;

  /** Route the master bus through the limiter and soft ceiling. */
  private static output(context: BaseAudioContext) {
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
    const master = context.createGain();
    master.gain.value = 0;
    master.connect(limiter);
    return master;
  }

  /** function Object() { [native code] } */
  constructor(
    readonly context: BaseAudioContext,
    createVoice: (gain: GainNode) => EngineVoice,
  ) {
    this.master = AudioGraph.output(context);
    this.world = context.createGain();
    this.world.connect(this.master);
    this.engineEffects = context.createGain();
    this.engineEffects.connect(this.world);
    this.radio = context.createGain();
    this.radio.connect(this.master);

    this.white = noiseBuffer(context, 2.3, false);
    this.brown = noiseBuffer(context, 5.1, true);

    this.engineGain = context.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(this.master);
    this.engine = createVoice(this.engineGain);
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
  }

  /** Start a silent filtered loop whose gain can be automated. */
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

  /** A burst of filtered noise with an exponential tail. */
  burst(
    type: BiquadFilterType,
    frequency: number,
    q: number,
    level: number,
    attack: number,
    decay: number,
    timing: number | { output: GainNode; delay: number } = 0,
  ) {
    const { context } = this;
    const output = typeof timing === "number" ? this.world : timing.output;
    const start = context.currentTime + (typeof timing === "number" ? timing : timing.delay);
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
    source.connect(filter).connect(gain).connect(output);
    source.start(start, Math.random() * 2);
    source.stop(start + attack + decay + 0.02);
  }

  /** A falling sine: the body of any thud. */
  thump(from: number, to: number, level: number, decay: number, destination: number | GainNode = this.world) {
    const { context } = this;
    const output = typeof destination === "number" ? this.world : destination;
    const start = context.currentTime + (typeof destination === "number" ? destination : 0);
    const tone = context.createOscillator();
    tone.frequency.setValueAtTime(from, start);
    tone.frequency.exponentialRampToValueAtTime(to, start + decay);
    const gain = context.createGain();
    gain.gain.setValueAtTime(level, start);
    gain.gain.exponentialRampToValueAtTime(level * 0.001, start + decay);
    tone.connect(gain).connect(output);
    tone.start(start);
    tone.stop(start + decay + 0.02);
  }
}
