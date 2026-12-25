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

class EngineSource extends AudioWorkletProcessor {
  constructor() {
    super();
    this.stopped = false;
    this.pop = new Pop();
    this.port.onmessage = ({ data }) => {
      if (data === "stop") this.stopped = true;
    };
  }
}

class EngineProcessor extends EngineSource {
  static get parameterDescriptors() {
    return [
      { name: "rpm", defaultValue: 0, minValue: 0, maxValue: 10000, automationRate: "k-rate" },
      { name: "load", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "pop", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
    ];
  }

  constructor({ processorOptions }) {
    super();
    this.firings = processorOptions.firings;
    this.phase = 0;
    this.cylinder = 0;
    this.jitter = 1;
    this.rpm = 0;
    this.load = 0;
    this.cursor = 0;
    this.lowIn = 0;
    this.lowOut = 0;
    this.tone = 0;
    this.pipe = new Float32Array(2048);
    this.pipeTone = 0;
    this.crank = 0;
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
      this.phase += (this.rpm * this.firings) / (60 * sampleRate);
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

      this.crank = (this.crank + this.rpm / 60 / sampleRate) % 1;
      const shake = Math.sin(TWO_PI * this.firings * this.crank) * 0.1;
      channel[i] = Math.tanh((this.tone * 1.9 + shake) * (0.75 + 0.55 * this.load));
    }
    return !this.stopped;
  }
}

registerProcessor("engine", EngineProcessor);

// The WASI C++ runtime links stdio, but the audio thread has no file descriptors.
const badDescriptor = () => 8; // WASI EBADF
const imports = {
  wasi_snapshot_preview1: { fd_close: badDescriptor, fd_seek: badDescriptor, fd_write: badDescriptor },
};

/** The compiled module is shared; each car gets its own crank and pipe history. */
class SimulatedEngine extends EngineSource {
  static parameterDescriptors = ["rpm", "load", "throttle", "boost", "primary", "secondary", "pop"].map((name) => ({
    name,
    minValue: 0,
    maxValue: name === "rpm" ? 10000 : 1,
    automationRate: "k-rate",
  }));

  constructor({ processorOptions }) {
    super();
    const { exports } = new WebAssembly.Instance(processorOptions.module, imports);
    exports._initialize();
    this.render = exports.render;
    const { native } = processorOptions.synthesis;
    const turbos = processorOptions.turbos;
    const values = [
      native.kind === "rotary" ? 1 : 0,
      turbos[0]?.pressure ?? 0,
      turbos[1]?.pressure ?? 0,
      native.compressorPrimaryHz,
      native.compressorSecondaryHz,
    ];
    const pad = (array, length) => Array.from({ length }, (_, i) => array[i] ?? 0);
    this.configure(values, native, pad);
    new Float64Array(exports.memory.buffer, exports.configuration(), values.length).set(values);
    const output = exports.initialize(sampleRate);
    this.samples = new Float32Array(exports.memory.buffer, output, 128);
  }

  configure(values, native, pad) {
    if (native.kind === "rotary") {
      values.push(
        native.rotors,
        native.compressionRatio,
        native.intakeEndTurns,
        native.burnTurns,
        native.exhaustStartTurns,
        native.inletCfm,
        native.outletCfm,
        ...pad(native.exhaustLengthsM, 4),
        Number(native.variableIntake),
        native.exhaustResponse,
      );
    } else {
      const control = { none: 0, "two-stage-runner": 1, "two-position-cam": 2, "continuous-cam": 3 };
      values.push(
        native.cylinders,
        native.boreM,
        native.strokeM,
        native.rodM,
        native.compressionRatio,
        native.intakeLiftM,
        native.exhaustLiftM,
        native.inletValves,
        native.inletDiameterM,
        native.exhaustDiameterM,
        native.camDurationDeg,
        native.inletCenterDeg,
        native.exhaustCenterDeg,
        ...native.ignitionAdvanceDeg,
        native.throttleDiameterM,
        native.camTravelDeg,
        ...pad(native.firingOrder, 12),
        ...pad(native.headerLengthsM, 12),
        native.runnerLengthM,
        native.primaryLengthM,
        native.tailLengthM,
        native.mechanicalGain,
        native.exhaustResponse,
        native.bankBias,
        native.oddFireDeg,
        Number(native.crossBankExhaust),
        control[native.intakeControl],
      );
    }
  }

  process(_inputs, [output], { rpm, load, throttle, boost, primary, secondary, pop }) {
    const channel = output[0];
    for (let i = 0; i < channel.length; i += 128) {
      const count = Math.min(128, channel.length - i);
      this.render(count, rpm[0], load[0], throttle[0], boost[0], primary[0], secondary[0]);
      if (count === 128) channel.set(this.samples, i);
      else for (let j = 0; j < count; ++j) channel[i + j] = this.samples[j];
    }
    this.pop.listen(pop[0]);
    if (this.pop.level > 0.0001) {
      for (let i = 0; i < channel.length; ++i) channel[i] += 0.3 * this.pop.next(Math.random() * 2 - 1);
    }
    return !this.stopped;
  }
}

registerProcessor("engine-sim", SimulatedEngine);
