import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { Group } from "three";
import { useGame, whereabouts } from "@arraona/shared";
import * as World from "~/shared/world";
import { CityStage } from "./city-stage";
import { advance } from "./city-follow";

/** Whether everything around the player is on the screen. */
export function isSettled(): boolean {
  const [x, , z] = whereabouts();
  return (
    World.cells.complete.size > 0 &&
    [...World.cells.loaded.keys()].every((id) => World.cells.complete.has(id) || World.distanceTo(id, x, z) > 0)
  );
}

/** The streamed city: ground, buildings, trees and street furniture of the cells around the player. */
export function City() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const group = useMemo(() => new Group(), []);
  const [city, setCity] = useState<CityStage | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    let opened: CityStage | undefined;
    let close: (() => void) | undefined;
    const fail = (message: string) => {
      // Later on the player waits at the edge while it is tried again.
      if (useGame.getState().phase === "loading") useGame.setState({ error: message });
    };
    CityStage.open(group, gl, { scene, camera, signal }).then(
      (made) => {
        opened = made;
        if (signal.aborted) return made.dispose();
        close = World.setStage(made);
        setCity(made);
      },
      (cause: unknown) => {
        if (!signal.aborted) fail(cause instanceof Error ? cause.message : String(cause));
      },
    );
    const silence = World.onFailure(fail);
    const ignore = World.cells.subscribe({ arrive: () => advance(0.5, "Edificios"), leave() {} });
    return () => {
      abort.abort();
      silence();
      ignore();
      close?.();
      if (close) opened?.dispose();
      setCity(null);
    };
  }, [group, gl, scene, camera]);

  // After Gameplay has moved the player and before anything reads the scene.
  useFrame((_, delta) => city?.frame(delta), -0.5);
  // Once every camera has had its say.
  useFrame((state) => city?.view(state.camera, state.clock.elapsedTime), 0.9);
  return <primitive object={group} />;
}
