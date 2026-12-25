import type { HitMaterial } from "@arraona/simulation";

import type { AudioGraph } from "./graph";
import { random } from "./graph";

const TUBE = [1, 2.76, 5.4, 8.93] as const;
const IRON = [1, 1.62, 2.41, 3.7] as const;
const GLASS = [1, 1.53] as const;

/** Impacts and movement effects. */
export class Collisions {
  /** function Object() { [native code] } */
  constructor(private readonly graph: AudioGraph) {}

  /** Match the footfall to walking or running. */
  footstep(running: boolean) {
    const level = (running ? 0.5 : 0.32) * random(0.8, 1.15);
    this.graph.thump(running ? 105 : 90, 52, level * 0.9, 0.07);
    this.graph.burst("bandpass", random(850, 1250), 0.8, level * 0.55, 0.003, running ? 0.06 : 0.05);
    // Heel first, then the sole.
    this.graph.burst("bandpass", random(2100, 2900), 0.7, level * 0.2, 0.006, 0.05, running ? 0.018 : 0.045);
  }

  /** Something meets water, from a foot, near 0, to a car at full speed, 1. */
  splash(strength: number) {
    this.graph.burst("lowpass", 420 + 500 * strength, 0.6, 0.35 + 0.9 * strength, 0.012, 0.12 + 0.6 * strength);
    this.graph.burst("bandpass", random(1100, 1700), 0.6, 0.12 + 0.6 * strength, 0.03, 0.16 + 0.9 * strength, 0.02);
    for (let i = 0; i < 3 + 6 * strength; i++) {
      const pitch = random(500, 1500);
      this.graph.thump(
        pitch,
        pitch * 1.7,
        random(0.01, 0.035),
        random(0.03, 0.07),
        0.1 + random(0, 0.25 + 0.7 * strength),
      );
    }
  }

  /** Use vertical speed to set landing impact. */
  landing(speed: number) {
    const level = Math.min(0.5, speed * 0.1);
    this.graph.thump(95, 42, level, 0.13);
    this.graph.burst("bandpass", 750, 0.7, level * 0.6, 0.003, 0.1);
  }

  /** `speed`: velocity lost in the knock, m/s. */
  collision(speed: number) {
    const force = Math.min(1, speed / 12);
    this.graph.thump(120 - 45 * force, 34, 0.35 + 0.6 * force, 0.16 + 0.2 * force);
    this.graph.burst("lowpass", 420 + 500 * force, 0.7, 0.3 + 0.5 * force, 0.002, 0.14 + 0.16 * force);
    if (force < 0.2) return;
    this.graph.burst("bandpass", 1700, 1.2, 0.5 * force, 0.002, 0.2 + 0.25 * force);
    this.graph.burst("highpass", 3600, 0.7, 0.16 * force, 0.004, 0.5 * force, 0.04);
  }

  /** A body that rings when it is struck: partials that die the sooner the higher they are. */
  private ring(pitch: number, partials: readonly number[], level: number, decay: number, delay = 0) {
    for (let k = 0; k < partials.length; k++) {
      const tone = pitch * partials[k]!;
      this.graph.thump(tone, tone * 0.985, level / (1 + k * 0.8), decay / (1 + k * 0.45), delay);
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
        this.graph.burst("bandpass", 2600, 1.4, 0.5 * level, 0.001, 0.12);
        this.ring(random(230, 270), TUBE, 0.13 * level, 0.6, random(0.7, 0.95));
        this.graph.burst("bandpass", 1500, 1, 0.24 * level, 0.002, 0.16, 0.8);
        break;
      case "iron":
        this.ring(random(300, 370), IRON, 0.3 * level, 0.4);
        this.graph.burst("lowpass", 900, 0.8, 0.5 * level, 0.001, 0.12);
        this.ring(random(410, 480), IRON, 0.1 * level, 0.25, random(0.25, 0.4));
        break;
      case "wood":
      case "tree":
        for (let k = 0; k < 7; k++) {
          this.graph.burst(
            "bandpass",
            random(650, 2400),
            2.5,
            random(0.25, 0.6) * level,
            0.001,
            random(0.03, 0.09),
            k === 0 ? 0 : random(0.01, 0.32),
          );
        }
        this.graph.thump(material === "tree" ? 85 : 140, 45, 0.5 * level, 0.22);
        if (material === "tree") this.graph.burst("highpass", 3800, 0.5, 0.2 * level, 0.18, 1.1, 0.15);
        break;
      case "concrete":
      case "masonry":
      case "soil":
        this.graph.thump(80, 32, 0.8 * level, 0.3);
        this.graph.burst("lowpass", 700, 0.7, 0.8 * level, 0.002, 0.3);
        for (let k = 0; k < 6; k++)
          this.graph.burst(
            "bandpass",
            random(500, 1300),
            1.6,
            random(0.1, 0.3) * level,
            0.002,
            0.07,
            random(0.08, 0.6),
          );
        break;
      case "plastic":
        this.graph.thump(105, 60, 0.85 * level, 0.28);
        this.graph.burst("bandpass", 380, 1.8, 0.9 * level, 0.002, 0.2);
        this.graph.burst("bandpass", 1100, 1.2, 0.25 * level, 0.002, 0.12, 0.05);
        break;
      case "glass":
        this.graph.burst("highpass", 4200, 0.6, 0.6, 0.001, 0.4);
        for (let k = 0; k < 14; k++)
          this.ring(random(2400, 6800), GLASS, random(0.015, 0.05), random(0.06, 0.2), random(0.01, 0.75));
        break;
      case "car":
        break;
    }
  };
}
