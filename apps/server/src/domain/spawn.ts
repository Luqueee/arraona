import type { Placed } from "@arraona/shared";
import type { Driver } from "./visibility";

export function canRelocate(driver: Driver | undefined, speed: number) {
  return !!driver?.motion && !driver.spawn && Math.abs(driver.motion[3][7]) < 3 && Math.abs(speed) < 3;
}

export function placeDriver(drivers: ReadonlyMap<string, Driver>, bays: Placed[], x: number, z: number): Driver {
  const free = (point: Pick<Placed, "x" | "z">) => {
    for (const other of drivers.values()) {
      if ((other.x - point.x) ** 2 + (other.z - point.z) ** 2 < 30) return false;
    }
    return true;
  };
  const spawn = free({ x, z }) ? undefined : bays.find(free);
  return { x: spawn?.x ?? x, z: spawn?.z ?? z, spawn };
}
