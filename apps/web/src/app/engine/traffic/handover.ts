import { CAR, type TrafficCar } from "@arraona/shared";

import { Held } from "./core/constants";

/** Applies the host's traffic snapshot while preserving cars held by physics. */
export function followTrafficSnapshot(
  local: TrafficCar[],
  remote: readonly TrafficCar[],
  state: Uint8Array,
  elapsed: number,
): void {
  for (let i = 0; i < local.length; i++) {
    if (state[i] === Held) continue;
    const car = local[i]!;
    Object.assign(car, remote[i]!);
    const distance = car.speed * elapsed;
    car.x -= Math.sin(car.heading) * distance;
    car.z -= Math.cos(car.heading) * distance;
    car.spin += distance / CAR.wheelRadius;
  }
}
