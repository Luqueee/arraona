import { useFrame, useLoader } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { MathUtils, Matrix4 } from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";

import * as Engine from "@arraona/engine";
import { CAR, type TrafficCar, useGame } from "@arraona/shared";
import { onRestoreStreet } from "@arraona/simulation";

import {
  createEntry,
  LIGHT_URL,
  placeParked,
  updateTrafficSignals,
  wreckagePool,
  type Entry,
  type ParkedCar,
} from "./model";
import { Fleet } from "./renderer";

function useWreckage(gltf: GLTF, fleet: Fleet): Engine.Wreckage {
  const pool = useMemo(() => wreckagePool(gltf, fleet), [gltf, fleet]);
  useEffect(() => {
    pool.users++;
    return () => {
      if (--pool.users === 0) pool.wreckage.dispose();
    };
  }, [pool]);
  return pool.wreckage;
}

/** A gentler touch than this leaves no mark worth a place in the pool, m/s. */
const TOUCH = 1;
const inverse = new Matrix4();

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
  const gltf = useLoader(GLTFLoader, LIGHT_URL);
  const [fleet, known, hits] = useMemo(
    () =>
      [
        new Fleet(gltf, PARKED_ROOM, "parked"),
        new WeakMap<ParkedCar, Entry>(),
        new Engine.HitLog("parked", CAR.mass),
      ] as const,
    [gltf],
  );
  const wreckage = useWreckage(gltf, fleet);
  const entries = useParkedEntries(cars, fleet, known);
  useEffect(() => () => fleet.dispose(), [fleet]);
  useEffect(() => hits.listen(), [hits]);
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
    fleet.begin(camera, 0);
    hits.drain((note) => {
      const entry = note.parked && known.get(note.parked);
      if (!entry || note.speed < TOUCH) return;
      const wreck = wreckage.claim(entry, fleet.materials[entry.silhouette]!, fleet.eye);
      wreck.knock(Engine.inCarFrame(note, inverse.copy(entry.matrix).invert()), clock.elapsedTime);
    });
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
/** Seconds of one indicator flash cycle. */
const BLINK = 0.72;
/** Render live traffic and register its collision targets for the lifetime of the fleet. */
export function TrafficCars({ cars }: { cars: TrafficCar[] }) {
  const gltf = useLoader(GLTFLoader, LIGHT_URL);
  const [fleet, entries, paints, serials, hits] = useMemo(
    () =>
      [
        new Fleet(gltf, [MAX_TRAFFIC, MAX_TRAFFIC], "traffic"),
        Array.from({ length: MAX_TRAFFIC }, (_, i) => createEntry(i, false)),
        Array.from({ length: MAX_TRAFFIC }, () => ""),
        Array.from({ length: MAX_TRAFFIC }, () => -1),
        new Engine.HitLog("traffic", CAR.mass),
      ] as const,
    [gltf],
  );
  const wreckage = useWreckage(gltf, fleet);
  useEffect(() => () => fleet.dispose(), [fleet]);
  useEffect(() => hits.listen(), [hits]);

  useFrame(({ camera, clock }) => {
    const hour = useGame.getState().timeOfDay;
    const night = 1 - MathUtils.smoothstep(hour, 6.75, 7.25) * (1 - MathUtils.smoothstep(hour, 19.25, 19.75));
    fleet.begin(camera, night);
    hits.drain((note) => {
      const entry = entries[note.index];
      if (!entry || note.speed < TOUCH) return;
      const wreck = wreckage.claim(entry, fleet.materials[entry.silhouette]!, fleet.eye);
      wreck.knock(Engine.inCarFrame(note, inverse.copy(entry.matrix).invert()), clock.elapsedTime);
    });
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
