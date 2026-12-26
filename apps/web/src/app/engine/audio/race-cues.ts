import type { AudioGraph } from "./graph";

/** Interaction and race cues. */
export class RaceCues {
  /** function Object() { [native code] } */
  constructor(private readonly graph: AudioGraph) {}

  /** Combine the latch and the delayed door thud. */
  door() {
    this.graph.burst("bandpass", 2300, 3, 0.12, 0.002, 0.03);
    this.graph.thump(130, 58, 0.4, 0.12, 0.05);
    this.graph.burst("lowpass", 620, 0.8, 0.3, 0.002, 0.09, 0.05);
  }

  /** Play the cranking sequence. */
  starter() {
    for (let i = 0; i < 5; i++)
      this.graph.burst("bandpass", 520 + (i % 2) * 90, 2.2, 1.1, 0.02, 0.09, 0.16 + i * 0.085);
  }

  /** The relay closes with a bright tick and releases with a lower, softer click. */
  indicator(on: boolean) {
    this.graph.burst("bandpass", on ? 3200 : 2100, 2.4, on ? 0.32 : 0.26, 0.0006, 0.024);
    this.graph.thump(on ? 940 : 680, on ? 620 : 430, on ? 0.14 : 0.11, 0.035);
  }

  /** Play the gear engagement transient. */
  shift() {
    this.graph.burst("bandpass", 1900, 2.2, 0.16, 0.002, 0.03);
    this.graph.thump(150, 80, 0.16, 0.06, 0.03);
  }

  /** The gearbox said no. */
  refuse() {
    this.graph.burst("bandpass", 950, 6, 0.3, 0.004, 0.09);
  }

  /** A struck wooden bar: a sine and its fourth harmonic, dying at different speeds. */
  private bar(pitch: number, level: number, delay = 0) {
    this.graph.thump(pitch, pitch * 0.997, level, 0.5, delay);
    this.graph.thump(pitch * 3.98, pitch * 3.96, level * 0.3, 0.12, delay);
  }

  /** Mark one countdown step. */
  countdownTick() {
    this.bar(392, 0.45);
  }

  /** Signal the start of the race. */
  go() {
    this.bar(784, 0.5);
    this.bar(1175, 0.3, 0.03);
  }

  /** Confirm a checkpoint crossing. */
  checkpoint() {
    this.bar(659, 0.42);
    this.bar(880, 0.42, 0.08);
  }

  /** Mark a completed lap. */
  lap() {
    this.bar(587, 0.42);
    this.bar(740, 0.42, 0.08);
    this.bar(988, 0.44, 0.16);
  }

  /** Play the finish cue. */
  finish() {
    const tune = [523, 659, 784, 1047, 784, 1047];
    for (let i = 0; i < tune.length; i++) this.bar(tune[i]!, 0.42, i * 0.115);
  }
}
