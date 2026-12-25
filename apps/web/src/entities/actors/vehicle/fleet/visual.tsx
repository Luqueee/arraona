import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { MathUtils } from "three";

import type * as Engine from "@arraona/engine";
import { type TrafficCar, useGame } from "@arraona/shared";
import { onRestoreStreet } from "@arraona/simulation";

import { createEntry, placeParked, updateTrafficSignals, type Entry, type ParkedCar } from "./model";
import type { Fleet } from "./renderer";
import { useFleet } from "./use-fleet";

/** Parked cars keep their identity while the city streams neighbouring cells. */
function parkedRoster() {
  const known = new WeakMap<ParkedCar, Entry>();
  return { known, lookup: ({ parked }: { parked: ParkedCar | null }) => (parked ? known.get(parked) : undefined) };
}

/** Parked cars of one silhouette that fit, near and far. */
const PARKED_ROOM = [128, 512] as const;

function useParkedEntries(cars: ParkedCar[], fleet: Fleet, known: WeakMap<ParkedCar, Entry>) {
  const entries = useMemo(
    () =>
      cars.map((car) => {
        const same = known.get(car);
        if (same) return same;
        // Its place tells it apart, so it looks the same when its part of the city comes back.
        const entry = createEntry(Math.abs(Math.round(car.x * 10) * 31 + Math.round(car.z * 10) * 17), true);
        entry.color.set(car.paint);
        placeParked(fleet, entry, car);
        known.set(car, entry);
        return entry;
      }),
    [fleet, known, cars],
  );
  return entries;
}

/** `cars` may change at any time; the ones that stay cost nothing. */
export function ParkedCars({ cars }: { cars: ParkedCar[] }) {
  const { fleet, roster, wreckage, begin } = useFleet("parked", PARKED_ROOM, parkedRoster);
  const entries = useParkedEntries(cars, fleet, roster.known);
  useEffect(
    () =>
      onRestoreStreet(() => {
        wreckage.restore();
        cars.forEach((car, i) => placeParked(fleet, entries[i]!, car));
      }),
    [wreckage, fleet, cars, entries],
  );
  useEffect(() => {
    // Those whose part of the city has left give up their place.
    const here = new Set<Engine.Wreckable>(entries);
    for (const { owner, release } of wreckage.wrecks) if (owner?.parked && !here.has(owner)) release();
  }, [wreckage, entries]);

  useFrame(({ camera, clock }, dt) => {
    begin(camera, 0, clock.elapsedTime);
    for (let i = 0; i < entries.length; i++) {
      const car = cars[i]!;
      if (car.loose) placeParked(fleet, entries[i]!, car);
      fleet.draw(entries[i]!);
    }
    fleet.end();
    wreckage.update(dt);
  });
  return (
    <>
      <primitive object={fleet.root} />
      <primitive object={wreckage.root} />
    </>
  );
}

const MAX_TRAFFIC = 32;
const TRAFFIC_ROOM = [MAX_TRAFFIC, MAX_TRAFFIC] as const;

/** Traffic slots survive respawns; serials distinguish successive occupants. */
function trafficRoster() {
  const entries = Array.from({ length: MAX_TRAFFIC }, (_, i) => createEntry(i, false));
  return {
    entries,
    paints: Array.from({ length: MAX_TRAFFIC }, () => ""),
    serials: Array.from({ length: MAX_TRAFFIC }, () => -1),
    lookup: ({ index }: { index: number }) => entries[index],
  };
}

/** Seconds of one indicator flash cycle. */
const BLINK = 0.72;
/** Render live traffic and register its collision targets for the lifetime of the fleet. */
export function TrafficCars({ cars }: { cars: TrafficCar[] }) {
  const { fleet, roster, begin } = useFleet("traffic", TRAFFIC_ROOM, trafficRoster);
  const { entries, paints, serials } = roster;
  useFrame(({ camera, clock }) => {
    const hour = useGame.getState().timeOfDay;
    const night = 1 - MathUtils.smoothstep(hour, 6.75, 7.25) * (1 - MathUtils.smoothstep(hour, 19.25, 19.75));
    begin(camera, night, clock.elapsedTime);
    const count = Math.min(cars.length, MAX_TRAFFIC);
    for (let i = 0; i < count; i++) {
      const car = cars[i]!;
      if (!car.active) continue;
      const entry = entries[i]!;
      if (serials[i] !== car.serial) {
        serials[i] = car.serial;
        entry.wreck?.release();
      }
      if (paints[i] !== car.paint) {
        paints[i] = car.paint;
        entry.color.set(car.paint);
      }
      // Each car flashes at its own moment.
      const flash = (clock.elapsedTime + i * 0.29) % BLINK < BLINK * 0.55 ? 1 : 0;
      updateTrafficSignals(entry, car, flash);
      fleet.place(entry, car.x, car.y, car.z, car.heading, car.pitch, 0, car.spin, car.steer);
      fleet.draw(entry);
    }
    fleet.end();
  });
  return <primitive object={fleet.root} />;
}
