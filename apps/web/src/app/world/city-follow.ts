import { runtime, useGame } from "@arraona/shared";
import * as World from "~/shared/world";

/** Moves the bar of the loading screen on. */
export function advance(progress: number, progressLabel: string) {
  const game = useGame.getState();
  if (game.phase === "loading" && progress > game.progress) useGame.setState({ progress, progressLabel });
}

export function followPlayer() {
  const { mode, car, person, drone } = runtime;
  if (mode === "fly") {
    World.follow(drone.position[0], drone.position[2], drone.velocity[0], drone.velocity[2]);
    return;
  }
  if (mode === "foot") {
    const [x, , z] = person.position;
    World.follow(x, z, -Math.sin(person.heading) * person.speed, -Math.cos(person.heading) * person.speed);
    return;
  }
  const [x, , z] = car.position;
  const [qx, qy, qz, qw] = car.quaternion;
  // The car points along its -Z.
  World.follow(x, z, -2 * (qx * qz + qw * qy) * car.speed, -(1 - 2 * (qx * qx + qy * qy)) * car.speed);
}
