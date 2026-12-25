import type { AudioFrame } from "./game-audio";
import { random, type AudioGraph } from "./graph";

const BLOW_OFF = 0.25;
const SHIFT_PUFF = 0.6;

/** Engine and turbo effects. */
export class EngineSounds {
  private closed = true;

  /** function Object() { [native code] } */
  constructor(private readonly graph: AudioGraph) {}

  /** Updates engine and turbo levels. */
  updateEngine(frame: AudioFrame, now: number, speaking: boolean) {
    const loud = this.graph.engine.update(frame, now, frame.voice);
    const engine = frame.engineOn ? loud * (speaking ? 0.4 : 1) : 0;
    this.graph.engineGain.gain.setTargetAtTime(engine, now, frame.engineOn ? 0.05 : 0.18);
    this.turbo(now, frame);
  }

  /** Clear turbo and exhaust tails when switching cars. */
  changeCar() {
    this.closed = true;
    this.graph.engineEffects.disconnect();
    this.graph.engineEffects = this.graph.context.createGain();
    this.graph.engineEffects.connect(this.graph.world);
    for (const gain of [this.graph.whistleGain.gain, this.graph.intake.gain.gain]) {
      gain.cancelScheduledValues(this.graph.context.currentTime);
      gain.setValueAtTime(0, this.graph.context.currentTime);
    }
  }

  /** Track throttle transitions to trigger pressure release once. */
  private turbo(now: number, { boost, compressors, throttle, upshifting, engineOn, release }: AudioFrame) {
    const pressure = engineOn ? boost : 0;
    const external = this.graph.engine.simulatesTurbos ? 0 : pressure;
    this.graph.whistle.frequency.setTargetAtTime(2500 + 4300 * Math.sqrt(pressure), now, 0.05);
    this.graph.whistleGain.gain.setTargetAtTime(0.036 * external ** 1.5, now, 0.05);
    this.graph.intake.filter.frequency.setTargetAtTime(2200 + 3000 * pressure, now, 0.05);
    this.graph.intake.gain.gain.setTargetAtTime(0.11 * external, now, 0.05);
    const closed = !engineOn || throttle < 0.2 || upshifting;
    if (engineOn && closed && !this.closed) this.blowOff(compressors, release, upshifting);
    this.closed = closed;
  }

  /** Recirculation returns air to the inlet rather than venting it to atmosphere. */
  private blowOff(compressors: readonly number[], release: AudioFrame["release"], upshifting: boolean) {
    if (release === "none") return;
    // Manifold boost has already dropped, but the compressors are still spinning.
    let trapped = 0;
    for (const bar of compressors) trapped += bar;
    if (trapped <= BLOW_OFF) return;
    const pressure = trapped * (upshifting ? SHIFT_PUFF : 1);
    const closed = release === "recirculating";
    this.graph.burst(
      "bandpass",
      (closed ? 950 : 2400) + 850 * pressure,
      closed ? 0.85 : 1.4,
      pressure * (closed ? 0.19 : 0.72),
      0.009,
      (closed ? 0.14 : 0.29) * Math.sqrt(pressure),
      { output: this.graph.engineEffects, delay: 0 },
    );
  }

  /** One pop of the exhaust, strength 0-1. */
  backfire(strength: number) {
    const now = this.graph.context.currentTime;
    this.graph.engine.pop(strength, now);
    if (strength < 0.25) return;
    this.graph.burst("bandpass", random(380, 620), 0.7, 2.5 * strength, 0.001, 0.045 + 0.07 * strength, {
      output: this.graph.engineEffects,
      delay: 0,
    });
    this.graph.thump(random(150, 190), 58, 1.3 * strength, 0.07 + 0.06 * strength, this.graph.engineEffects);
    // The housefronts answer a real bang.
    if (strength > 0.6)
      this.graph.burst("lowpass", 1100, 0.5, 0.16 * strength, 0.012, 0.28, {
        output: this.graph.engineEffects,
        delay: 0.07,
      });
  }
}
