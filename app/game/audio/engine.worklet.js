// @ts-nocheck: AudioWorkletGlobalScope has no typings in the DOM library.

/** How evenly each cylinder pulls; the unevenness gives idle its beat. */
const CYLINDERS = [1, 0.86, 0.95, 0.8];
const TWO_PI = 2 * Math.PI;

/** One pop in the exhaust at a time: noise that dies away. The `pop` parameter rises to its strength to set it off. */
class Pop {
  constructor() {
    this.armed = true;
    this.level = 0;
    this.fall = 0;
  }

  /** Once per block. */
  listen(strength) {
    if (strength > 0 && this.armed) {
      this.level = 0.45 + 1.25 * strength;
      this.fall = Math.exp(-1 / (sampleRate * (0.002 + 0.002 * Math.random() + 0.005 * strength)));
    }
    this.armed = strength === 0;
  }

  next(noise) {
    this.level *= this.fall;
    return noise * this.level;
  }
}

/** Four-stroke four-cylinder engine: one pressure pulse per firing, ringing through two exhaust lengths. */
class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "rpm", defaultValue: 0, minValue: 0, maxValue: 8000, automationRate: "k-rate" },
      { name: "load", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "pop", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
    ];
  }

  constructor() {
    super();
    this.phase = 0;
    this.cylinder = 0;
    this.jitter = 1;
    this.rpm = 0;
    this.load = 0;
    this.pipe = new Float32Array(2048);
    this.cursor = 0;
    this.pipeTone = 0;
    this.lowIn = 0;
    this.lowOut = 0;
    this.tone = 0;
    this.crank = 0;
    this.pop = new Pop();
    this.longPipe = Math.round(sampleRate * 0.0061);
    this.shortPipe = Math.round(sampleRate * 0.0023);
  }

  process(_inputs, [output], { rpm, load, pop }) {
    const channel = output[0];
    const { pipe, longPipe, shortPipe } = this;
    this.pop.listen(pop[0]);
    const mask = pipe.length - 1;
    for (let i = 0; i < channel.length; i++) {
      this.rpm += (rpm[0] - this.rpm) * 0.0012;
      this.load += (load[0] - this.load) * 0.0012;
      if (this.rpm < 60) {
        channel[i] = 0;
        continue;
      }
      this.phase += this.rpm / 30 / sampleRate;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.cylinder = (this.cylinder + 1) & 3;
        this.jitter = 0.93 + Math.random() * 0.14;
      }
      const strength = CYLINDERS[this.cylinder] * this.jitter * (0.42 + 0.58 * this.load);
      // Slow revs leave a gap between firings, so the pulse sharpens to stay a knock rather than a hum.
      const sharp = 6 + 9 * Math.max(0, 1 - this.rpm / 2600);
      const pulse = (Math.exp(-sharp * this.phase) - Math.exp(-5 * sharp * this.phase)) * 1.7;
      const noise = Math.random() * 2 - 1;
      const hiss = noise * Math.exp(-7 * this.phase) * (0.07 + 0.13 * this.load);

      const echo = pipe[(this.cursor - longPipe) & mask] * 0.6 + pipe[(this.cursor - shortPipe) & mask] * 0.25;
      this.pipeTone += (echo - this.pipeTone) * 0.32;
      const pressure = (pulse + hiss) * strength + this.pop.next(noise) - this.pipeTone * 0.82;
      pipe[this.cursor & mask] = pressure;
      this.cursor++;

      // Remove the standing pressure, then darken the note when the throttle is closed.
      this.lowOut = 0.9955 * (this.lowOut + pressure - this.lowIn);
      this.lowIn = pressure;
      const openness = 0.12 + 0.2 * this.load + 0.14 * (this.rpm / 6500);
      this.tone += (this.lowOut - this.tone) * openness;

      // Second-order shake of an inline four plus a trace of valve gear.
      this.crank = (this.crank + (this.rpm / 60) / sampleRate) % 1;
      const shake = Math.sin(TWO_PI * 2 * this.crank) * 0.1 + Math.sin(TWO_PI * 11 * this.crank) * 0.008;
      channel[i] = Math.tanh((this.tone * 1.9 + shake) * (0.75 + 0.55 * this.load));
    }
    return true;
  }
}

registerProcessor("engine", EngineProcessor);

/** Pull of the cylinders in firing order 1-5-3-6-2-4. They alternate between the front and the rear three. */
const SIX = [1, 0.98, 1.01, 0.97, 0.99, 0.98];
/** Seconds that the sound takes along each bank's manifold and along the exhaust. */
const MANIFOLDS = [0.00295, 0.003];
const EXHAUST = 0.0082;
/** Metal that rings at high revs: frequency, damping and level. */
const RINGS = [
  [1020, 0.2, 0.62],
  [2150, 0.16, 0.3],
];

const ramp = (value, from, to) => Math.min(1, Math.max(0, (value - from) / (to - from)));

/**
 * Turbocharged straight six. Three even firings per turn make the third order the loudest; each bank of three has its
 * own manifold and both share one exhaust.
 */
class StraightSixProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return EngineProcessor.parameterDescriptors;
  }

  constructor() {
    super();
    this.phase = 0;
    this.cylinder = 0;
    this.jitter = 1;
    this.rpm = 0;
    this.load = 0;
    this.cursor = 0;
    this.pipes = [new Float32Array(1024), new Float32Array(1024)];
    this.exhaust = new Float32Array(1024);
    this.lengths = MANIFOLDS.map((seconds) => Math.round(sampleRate * seconds));
    this.exhaustLength = Math.round(sampleRate * EXHAUST);
    this.soft = [0, 0];
    this.exhaustSoft = 0;
    this.lowIn = 0;
    this.lowOut = 0;
    this.tone = 0;
    this.rasp = 0;
    this.rings = RINGS.map(([frequency, damping, level]) => ({
      tune: 2 * Math.sin((Math.PI * frequency) / sampleRate),
      damping,
      level,
      low: 0,
      band: 0,
    }));
    this.pop = new Pop();
  }

  process(_inputs, [output], { rpm, load, pop }) {
    const channel = output[0];
    const { pipes, lengths, soft, exhaust, exhaustLength, rings } = this;
    this.pop.listen(pop[0]);
    const mask = exhaust.length - 1;
    for (let i = 0; i < channel.length; i++) {
      this.rpm += (rpm[0] - this.rpm) * 0.0012;
      this.load += (load[0] - this.load) * 0.0025;
      if (this.rpm < 60) {
        channel[i] = 0;
        continue;
      }
      const { rpm: revs, load: pull } = this;
      this.phase += revs / 20 / sampleRate;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.cylinder = (this.cylinder + 1) % 6;
        const unrest = 0.02 + 0.05 * ramp(revs, 1500, 800);
        this.jitter = 1 + (Math.random() * 2 - 1) * unrest;
      }
      const { phase, cylinder } = this;
      const bank = cylinder & 1;
      const noise = Math.random() * 2 - 1;
      const strength = SIX[cylinder] * this.jitter * (0.34 + 0.66 * pull);
      const sharp = 4.6 + 5 * ramp(revs, 2400, 700);
      const pulse = (Math.exp(-sharp * phase) - Math.exp(-6 * sharp * phase)) * 1.6 * strength;

      let gas = 0;
      for (let b = 0; b < 2; b++) {
        const pipe = pipes[b];
        soft[b] += (pipe[(this.cursor - lengths[b]) & mask] - soft[b]) * 0.4;
        const pressure = (b === bank ? pulse : 0) - soft[b] * 0.55;
        pipe[this.cursor & mask] = pressure;
        gas += pressure;
      }
      const bang = this.pop.next(noise);
      this.exhaustSoft += (exhaust[(this.cursor - exhaustLength) & mask] - this.exhaustSoft) * 0.2;
      const pressure = gas + bang - this.exhaustSoft * 0.5;
      exhaust[this.cursor & mask] = pressure;
      this.cursor++;

      this.lowOut = 0.9965 * (this.lowOut + pressure - this.lowIn);
      this.lowIn = pressure;
      // The turbines take the edge off the exhaust; an open throttle gives some of it back.
      this.tone += (this.lowOut - this.tone) * (0.07 + 0.1 * pull + 0.13 * (revs / 6800));

      const howl = ramp(revs, 4200, 6300) * (0.25 + 0.75 * pull);
      let metal = 0;
      for (const ring of rings) {
        ring.low += ring.tune * ring.band;
        ring.band += ring.tune * (this.lowOut - ring.low - ring.damping * ring.band);
        metal += ring.band * ring.damping * ring.level;
      }

      // Torn gas behind each firing.
      const torn = noise * Math.exp(-5 * phase) * strength;
      this.rasp += (torn - this.rasp) * 0.45;
      const rasp = (torn - this.rasp) * pull * pull * (0.16 + 0.3 * (revs / 6800));

      const sum = this.tone * 2 + metal * howl * 3.4 + rasp + bang * 0.25;
      channel[i] = Math.tanh(sum * (0.7 + 0.35 * pull));
    }
    return true;
  }
}

registerProcessor("straight-six", StraightSixProcessor);
