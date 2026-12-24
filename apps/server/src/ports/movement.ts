import type { Motion, Correction } from "@arraona/protocol";
export interface Movement {
  submit(id: string, proposal: Motion, now: number): void;
  remove(id: string): void;
  step(publish: (id: string, motion: Motion, correction?: Correction) => void): void;
  dispose(): void;
}
