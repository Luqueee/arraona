import { cellAt, useGame } from "@arraona/shared";
import type { Controls } from "@arraona/simulation";
import { geometryEffective } from "~/shared/world";

import type { InputState } from "../input";

export const benchmarking = new URLSearchParams(globalThis.location?.search).get("benchmark") === "1";

type DrivingInput = Partial<Pick<InputState, "forward" | "back" | "left" | "right" | "handbrake">>;
interface Route {
  seed: number;
  inputs: { tick: number; input: DrivingInput }[];
  checkpoints: number[];
}

/** Sample the actual pose before each physics tick, not an interpolated camera frame. */
export class BenchmarkRoute {
  private route?: Route;
  private tick = 0;
  private next = 0;
  private input: DrivingInput = {};
  private readonly poses: { tick: number; position: number[]; cell: string }[] = [];

  readonly api = {
    startBenchmark: (route: Route) => {
      this.route = route;
      this.tick = this.next = this.poses.length = 0;
      this.input = {};
    },
    benchmarkActive: (timeOfDay: number) => {
      const game = useGame.getState();
      return game.phase === "playing" && game.quality === "ultra" && game.timeOfDay === timeOfDay;
    },
    benchmarkState: () => {
      const { quality, timeOfDay } = useGame.getState();
      return {
        tick: this.tick,
        seed: this.route?.seed,
        checkpoints: this.poses.slice(),
        quality,
        timeOfDay,
        geometryEffective,
      };
    },
  };

  readonly beforeStep = (controls: Controls, vehicle: { position: { x: number; y: number; z: number } }) => {
    const route = this.route;
    if (!route) return;
    const tick = this.tick++;
    if (route.checkpoints[this.poses.length] === tick) {
      const { x, y, z } = vehicle.position;
      this.poses.push({ tick, position: [x, y, z], cell: cellAt(x, z) });
    }
    while (route.inputs[this.next]?.tick === tick) Object.assign(this.input, route.inputs[this.next++]!.input);
    const { forward = 0, back = 0, left = 0, right = 0, handbrake = false } = this.input;
    controls.forward = forward;
    controls.back = back;
    controls.steer = left - right;
    controls.handbrake = handbrake;
    controls.moveX = right - left;
    controls.moveY = forward - back;
    controls.keys = true;
  };
}
