import type { AudioFrame } from "./game-audio";
import type { AudioGraph } from "./graph";
import { random } from "./graph";

const ROTORS = [148, 151.5, 297] as const;
const ROTORS_STOP = 0.7;

/** Drone and city ambience. */
export class Ambience {
  /** Only while the drone flies. */
  private rotors: { tones: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private nextCar: number;
  private nextBird: number;
  /** Stagger ambient events from the current audio clock. */
  constructor(private readonly graph: AudioGraph) {
    this.nextCar = graph.context.currentTime + 3;
    this.nextBird = graph.context.currentTime + 1.5;
  }

  /** Updates continuous world sounds and intermittent ambience. */
  updateAmbience(frame: AudioFrame, now: number) {
    const { driving } = frame;
    const speed = Math.abs(frame.speed);
    this.graph.squeal.gain.gain.setTargetAtTime(frame.squeal * 2.1, now, frame.squeal > 0.05 ? 0.04 : 0.09);
    this.graph.squeal.filter.frequency.setTargetAtTime(880 + frame.squeal * 420, now, 0.08);
    this.graph.squealTone.frequency.setTargetAtTime(700 + frame.squeal * 190, now, 0.08);

    this.hum(now, frame.rotors);
    // Open-air wind belongs to the drone. In the car keep the lower tyre noise.
    const rush = !driving && frame.rotors > 0 ? Math.min(1, frame.airspeed / 60) : 0;
    this.graph.wind.gain.gain.setTargetAtTime(rush * rush * 0.34, now, 0.15);
    this.graph.wind.filter.frequency.setTargetAtTime(320 + rush * 900, now, 0.2);
    this.graph.road.gain.gain.setTargetAtTime(driving ? Math.min(1, speed / 25) * 0.22 : 0, now, 0.12);
    this.graph.gravel.gain.gain.setTargetAtTime(frame.scrabble * 0.75, now, 0.05);
    this.graph.wash.gain.gain.setTargetAtTime(frame.wash * 0.6, now, 0.1);
    this.graph.wash.filter.frequency.setTargetAtTime(420 + frame.wash * 700, now, 0.15);
    const bumps = driving ? frame.rumble * 0.95 : 0;
    this.graph.bumps.gain.gain.setTargetAtTime(bumps, now, 0.05);
    this.graph.bumpDepth.gain.setTargetAtTime(bumps * 0.8, now, 0.05);
    this.graph.bumpBeat.frequency.setTargetAtTime(frame.rumbleRate, now, 0.05);
    // The cabin shuts most of the street out.
    this.graph.city.gain.gain.setTargetAtTime(driving ? 0.05 : 0.13, now, 0.4);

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

  /** Start and stop the rotor bank with the drone. */
  private hum(now: number, work: number) {
    const { context } = this.graph;
    const { rotors } = this;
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
      filter.connect(gain).connect(this.graph.world);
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

  /** Schedule one passing vehicle in the ambient mix. */
  private passingCar(now: number, level: number) {
    const { context } = this.graph;
    const duration = random(4, 8);
    const source = context.createBufferSource();
    source.buffer = this.graph.brown;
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
    source.connect(filter).connect(gain).connect(pan).connect(this.graph.world);
    source.start(now, Math.random() * 4);
    source.stop(now + duration);
  }

  /** Schedule a short sequence of bird calls. */
  private sparrow(now: number) {
    const { context } = this.graph;
    const pan = context.createStereoPanner();
    pan.pan.value = random(-0.8, 0.8);
    pan.connect(this.graph.world);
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
