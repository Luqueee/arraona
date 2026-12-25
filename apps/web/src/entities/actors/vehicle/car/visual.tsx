import { useFrame, useLoader } from "@react-three/fiber";
import { Suspense, useDeferredValue, useEffect, useLayoutEffect, useMemo } from "react";
import type { Object3D } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import * as Engine from "@arraona/engine";
import { runtime, type CarId, type CarMod, CARS, type CarState, useGame } from "@arraona/shared";
import { onRestoreStreet } from "@arraona/simulation";
import { useRace, animateWalkers, useWalk } from "~/shared/network";
import { onRadioScreen } from "~/shared/radio";

import cabinUrl from "../../../../../../../assets/vehicles/interiors/rx7_cabin.glb?url";
import { CharacterVisual, Driver } from "../../character/character-visual";
import { cockpits, fitControls } from "../cabin";
import { Kn5Loader } from "../kn5/loader";
import { ModBoundary } from "../mod-boundary";
import { useMods } from "../mods";
import { MODELS, resolveFittings, type CarFittings, usePlayerFittings } from "./fittings";
import { CarRig } from "./rig";

interface DrivenCarProps {
  state: CarState;
  carId: CarId;
  mod: CarMod | null;
  remote?: boolean;
  driver?: string;
}

/** Use the donor cabin only for local cars with a configured cockpit. */
function DrivenCar(props: DrivenCarProps) {
  return !props.remote && props.mod && cockpits[props.mod.id] ? <RaceCar {...props} /> : <MountedCar {...props} />;
}

/** Load the shared cabin separately so changing exteriors can reuse it. */
function RaceCar(props: DrivenCarProps) {
  // Cache one donor across the garage, independently of the selected exterior.
  const cabin = useLoader(GLTFLoader, cabinUrl);
  return <MountedCar {...props} cabin={cabin.scene} />;
}

/** Tie repair, radio and hit subscriptions to the mounted rig, not to individual frames. */
function useMountedCarEffects({
  rig,
  hits,
  fittings,
  model,
  remote,
}: {
  rig: CarRig;
  hits: Engine.HitLog;
  fittings: CarFittings;
  model: string;
  remote: boolean;
}) {
  useEffect(() => (remote ? undefined : hits.listen()), [hits, remote]);
  useEffect(() => {
    if (remote) return;
    const repair = () => rig.bodywork.repair();
    const leave = [Engine.onRepairPlayerCar(repair), onRestoreStreet(repair)];
    return () => leave.forEach((stop) => stop());
  }, [rig, remote]);
  useLayoutEffect(() => {
    if (!remote) usePlayerFittings.setState({ fittings, model });
  }, [fittings, model, remote]);
  useEffect(() => {
    if (remote) return () => rig.dispose();
    rig.showRadio();
    const leave = onRadioScreen(() => rig.showRadio());
    return () => {
      leave();
      rig.dispose();
    };
  }, [rig, remote]);
}

/** Build a rig for this model and update its pose and mirrors on the existing frame loop. */
function MountedCar({ state, carId, mod, remote = false, driver, cabin }: DrivenCarProps & { cabin?: Object3D }) {
  const model = mod?.model ?? MODELS[carId];
  const cockpit = mod ? cockpits[mod.id] : undefined;
  const car = useLoader(/\.kn5$/i.test(model) ? Kn5Loader : GLTFLoader, model);
  const scene = useMemo(() => {
    const source = cabin && cockpit?.replaceControls ? fitControls(car.scene, cabin) : car.scene;
    // Fittings measure the rim in steering space before CarRig merges the meshes.
    // KN5 parts arrive with local matrices only, in different authoring frames.
    source.updateMatrixWorld(true);
    return source;
  }, [car, cabin, cockpit]);
  const fittings = useMemo(() => resolveFittings(scene, carId, mod), [scene, carId, mod]);
  const size = mod?.size ?? CARS[carId];
  const rig = useMemo(
    () => new CarRig(scene, fittings, model, size, remote, cabin, cockpit),
    [scene, fittings, model, size, remote, cabin, cockpit],
  );
  const hits = useMemo(() => new Engine.HitLog("player", size.mass), [size]);
  /** Tie repair, radio and hit subscriptions to the mounted rig, not to individual frames. */
  useMountedCarEffects({ rig, hits, fittings, model, remote });
  useFrame(({ camera }, dt) => rig.update(state, hits, dt, camera));
  useFrame(({ camera, gl, scene }, dt) => {
    const reversing = state.gear < 0 && runtime.mode === "car" && useGame.getState().phase === "playing";
    if (rig.rear) rig.rear.warming = useGame.getState().phase === "loading";
    rig.rear?.setReverse(reversing);
    rig.rear?.update(gl, scene, camera.position, dt);
  }, 0.75);
  useFrame(({ gl, size }) => rig.rear?.display(gl, size.width, size.height, state.wheels), 2);
  return (
    <>
      <primitive object={rig.scene} />
      {driver && (
        <Suspense fallback={null}>
          <Driver car={state} person={driver} fittings={fittings} />
        </Suspense>
      )}
    </>
  );
}

/** Keep the built-in car visible while the remote mod loads or if it fails. */
function RemoteCar({
  state,
  carId,
  modId,
  driver,
}: {
  state: CarState;
  carId: CarId;
  modId: string | null;
  driver?: string;
}) {
  const mod = useMods(({ mods }) => mods.find(({ id }) => id === modId) ?? null);
  const fallback = <DrivenCar remote state={state} carId={carId} mod={null} driver={driver} />;
  return (
    <Suspense fallback={fallback}>
      <ModBoundary key={`${carId}:${modId}`} fallback={fallback}>
        <DrivenCar remote state={state} carId={carId} mod={mod} driver={driver} />
      </ModBoundary>
    </Suspense>
  );
}

/** Render the selected opponent with the same fallback as online drivers. */
export function RivalCar({ state }: { state: CarState }) {
  const rival = useRace((race) => race.rival);
  return rival ? <RemoteCar state={state} {...rival} /> : null;
}

/** All city players, each following the interpolated state held by the multiplayer client. */
export function PeerCars() {
  const peers = useRace((race) => race.peers);
  const walkers = useWalk((walk) => walk.walkers);
  useFrame(() => animateWalkers());
  return (
    <>
      {peers.map((peer) => {
        const walker = walkers.find((candidate) => candidate.id === peer.id);
        return (
          <RemoteCar
            key={peer.id}
            state={peer.car}
            carId={peer.carId}
            modId={peer.modId}
            driver={walker?.mode === "car" ? walker.person : undefined}
          />
        );
      })}
      {walkers
        .filter((walker) => walker.mode === "foot")
        .map((walker) => (
          <Suspense key={walker.id} fallback={null}>
            <CharacterVisual state={walker.state} person={walker.person} />
          </Suspense>
        ))}
    </>
  );
}

/** The player's car, whichever they chose. The previous one stays until the new model has loaded. */
export function CarVisual({ state }: { state: CarState }) {
  const carId = useGame((game) => game.carId);
  const modId = useGame((game) => game.modId);
  const mod = useMods(({ mods }) => mods.find(({ id }) => id === modId) ?? null);
  const chosen = useDeferredValue(useMemo(() => ({ carId, mod }), [carId, mod]));
  const builtIn = <DrivenCar state={state} carId={chosen.carId} mod={null} />;
  return (
    <Suspense fallback={null}>
      {chosen.mod ? (
        <ModBoundary key={chosen.mod.id} fallback={builtIn}>
          <DrivenCar state={state} {...chosen} />
        </ModBoundary>
      ) : (
        builtIn
      )}
    </Suspense>
  );
}
