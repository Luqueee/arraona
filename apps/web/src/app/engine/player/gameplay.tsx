import RAPIER from "@dimforge/rapier3d-compat";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { PerspectiveCamera } from "three";

import { onTrack, runtime, useGame, type CellId } from "@arraona/shared";
import type { ParkedCar, StaticWorld } from "@arraona/simulation";
import * as Actors from "~/entities/actors";
import { cells, requestCells } from "~/shared/world";

import { Pedestrians } from "./pedestrians";
import { START_CELL } from "./session/common";
import { Session } from "./session/session";

let rapierReady: Promise<void> | null = null;

/** Those of all loaded cells. The objects of a cell last as long as it does: ParkedCars knows them by identity. */
function AllParked({ ground }: { ground: StaticWorld }) {
  const [parked, setParked] = useState<readonly { id: CellId; cars: readonly ParkedCar[] }[]>([]);
  useEffect(() => {
    const unsubscribe = cells.subscribe({
      // The simulation has been told first.
      arrive: ({ id }) => setParked((all) => [...all, { id, cars: ground.parkedIn(id) }]),
      leave: ({ id }) => setParked((all) => all.filter((other) => other.id !== id)),
    });
    return () => {
      unsubscribe();
      setParked([]);
    };
  }, [ground]);
  const cars = useMemo(() => parked.flatMap((cell) => cell.cars), [parked]);
  return <Actors.ParkedCars cars={cars} />;
}

export function Gameplay({ sessionRef }: { sessionRef: RefObject<Session | null> }) {
  const canvas = useThree((state) => state.gl.domElement);
  const [session, setSession] = useState<Session | null>(sessionRef.current);

  useEffect(() => {
    if (sessionRef.current) {
      sessionRef.current.bindCanvas(canvas);
      setSession(sessionRef.current);
      return;
    }
    let cancelled = false;
    rapierReady ??= RAPIER.init();
    const start = requestCells([START_CELL]);
    Promise.all([rapierReady, start.ready])
      .then(() => {
        if (cancelled) return;
        const created = new Session(canvas);
        sessionRef.current = created;
        setSession(created);
        // From here on the player's position keeps the cells around it.
        start.release();
      })
      .catch((cause: unknown) => useGame.setState({ error: cause instanceof Error ? cause.message : String(cause) }));
    return () => {
      cancelled = true;
      start.release();
    };
  }, [canvas, sessionRef]);

  // Ahead of every other subscriber, so all of them see this frame's state.
  useFrame(({ camera, gl }, delta) => session?.frame(delta, camera as PerspectiveCamera, gl.toneMappingExposure), -1);

  if (!session) return null;
  return (
    <>
      <Actors.CarVisual state={runtime.car} />
      {session.online && <Actors.RivalCar state={session.online.car} />}
      {!onTrack && <Actors.PeerCars />}
      <Actors.CharacterVisual state={runtime.person} />
      {session.crowd && <Pedestrians crowd={session.crowd} />}
      <Actors.Driver car={runtime.car} />
      <AllParked ground={session.simulation.ground} />
      {!onTrack && <Actors.TrafficCars cars={session.simulation.trafficView} />}
      <primitive object={session.scenery} />
    </>
  );
}
