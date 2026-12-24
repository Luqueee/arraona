export interface Place {
  /** The camera is in the cabin; otherwise the sound comes through the bodywork. */
  inside: boolean;
  /** From the car, as a share of the distance at which it is no longer heard. */
  distance: number;
}

const INSIDE = { level: 0.6, tone: 8500 };
const OUTSIDE = { level: 0.34, tone: 620 };
const STATIC_BURST = 0.5;
/** What is left of the static while a slow station connects. */
const STATIC_REST = 0.07;

/** The speakers of the car as heard from around it, and the static between stations. */
export class CarSpeakers {
  private readonly input: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly level: GainNode;
  private readonly analyser: AnalyserNode;
  private readonly samples = new Float32Array(1024);
  private readonly noise: AudioBuffer;
  private static: { source: AudioBufferSourceNode; whistle: OscillatorNode; gain: GainNode } | null = null;

  constructor(
    private readonly context: AudioContext,
    output: AudioNode,
  ) {
    this.input = context.createGain();
    // Small cones in the doors: no deep bass, and a bump in the voices.
    const bass = context.createBiquadFilter();
    bass.type = "highpass";
    bass.frequency.value = 95;
    const voices = context.createBiquadFilter();
    voices.type = "peaking";
    voices.frequency.value = 1900;
    voices.Q.value = 0.8;
    voices.gain.value = 3;
    this.tone = context.createBiquadFilter();
    this.tone.type = "lowpass";
    this.level = context.createGain();
    this.level.gain.value = 0;
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = this.samples.length;
    this.input.connect(bass).connect(voices).connect(this.tone).connect(this.level).connect(output);

    this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  /** A context the browser holds back would stall whatever is connected to it. */
  get running() {
    return this.context.state === "running";
  }

  static loudness({ inside, distance }: Place, volume: number) {
    // Loudness is roughly the square of the slider.
    return (inside ? INSIDE : OUTSIDE).level * volume * volume * (1 - distance) ** 2;
  }

  place(place: Place, volume: number) {
    const now = this.context.currentTime;
    this.level.gain.setTargetAtTime(CarSpeakers.loudness(place, volume), now, 0.1);
    this.tone.frequency.setTargetAtTime((place.inside ? INSIDE : OUTSIDE).tone, now, 0.1);
  }

  connect(element: HTMLAudioElement): MediaElementAudioSourceNode {
    const source = this.context.createMediaElementSource(element);
    source.connect(this.input);
    source.connect(this.analyser);
    return source;
  }

  /** Whether any sound has come out of the source; stops listening once it has. */
  hears(source: MediaElementAudioSourceNode): boolean {
    this.analyser.getFloatTimeDomainData(this.samples);
    if (this.samples.every((sample) => sample === 0)) return false;
    source.disconnect(this.analyser);
    return true;
  }

  /** A burst of noise with the whistle of a passing carrier, then a faint hiss until `stopStatic`. */
  startStatic() {
    this.stopStatic();
    const { context } = this;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(STATIC_BURST, now + 0.02);
    gain.gain.setTargetAtTime(STATIC_REST, now + 0.3, 0.12);
    gain.connect(this.input);
    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const band = context.createBiquadFilter();
    band.type = "bandpass";
    band.Q.value = 0.6;
    band.frequency.setValueAtTime(900, now);
    band.frequency.linearRampToValueAtTime(2600, now + 0.4);
    source.connect(band).connect(gain);
    source.start(now, Math.random());
    const whistle = context.createOscillator();
    whistle.frequency.setValueAtTime(2400, now);
    whistle.frequency.exponentialRampToValueAtTime(260, now + 0.35);
    const whistleGain = context.createGain();
    whistleGain.gain.value = 0.12;
    whistle.connect(whistleGain).connect(gain);
    whistle.start(now);
    whistle.stop(now + 0.35);
    this.static = { source, whistle, gain };
  }

  stopStatic() {
    if (!this.static) return;
    const { source, gain } = this.static;
    this.static = null;
    const now = this.context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, 0.05);
    source.stop(now + 0.4);
  }
}
