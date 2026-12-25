import { useLoader } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { type Camera, Matrix4 } from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";

import * as Engine from "@arraona/engine";
import { CAR } from "@arraona/shared";
import { groundHeight } from "~/shared/world";

import { axlesOf, type Entry, LIGHT_URL, lightMesh, SILHOUETTES } from "./model";
import { Fleet } from "./renderer";

/** Minimum speed in m/s that leaves a visible dent. */
const TOUCH = 1;
type Visit = Parameters<Engine.HitLog["drain"]>[0];
type Roster = { lookup: (note: Parameters<Visit>[0]) => Entry | undefined };

/** One pool for the street, whoever the cars belong to. */
const pools = new WeakMap<GLTF, { wreckage: Engine.Wreckage; users: number }>();

/** Reuse the same wreckage across traffic and parked cars loading the same model. */
function wreckagePool(gltf: GLTF, fleet: Fleet) {
  const known = pools.get(gltf);
  if (known) return known;
  const models = SILHOUETTES.map((name) => {
    const { geometry } = lightMesh(gltf.scene, name);
    return { geometry, blueprint: Engine.lightBlueprint(geometry, axlesOf(gltf.scene, name)) };
  });
  const made = { wreckage: new Engine.Wreckage(models, fleet.materials[0]!, groundHeight), users: 0 };
  pools.set(gltf, made);
  return made;
}

/** Bind each collision stream to its renderer, sharing wrecks across both street populations. */
export function useFleet<T extends Roster>(
  kind: "parked" | "traffic",
  room: readonly [number, number],
  createRoster: () => T,
) {
  const gltf = useLoader(GLTFLoader, LIGHT_URL);
  const session = useMemo(() => {
    const fleet = new Fleet(gltf, room, kind);
    const roster = createRoster();
    const pool = wreckagePool(gltf, fleet);
    const hits = new Engine.HitLog(kind, CAR.mass);
    const inverse = new Matrix4();
    let elapsed = 0;
    const apply: Visit = (note) => {
      if (note.speed < TOUCH) return;
      const entry = roster.lookup(note);
      if (!entry) return;
      const wreck = pool.wreckage.claim(entry, fleet.materials[entry.silhouette]!, fleet.eye);
      wreck.knock(Engine.inCarFrame(note, inverse.copy(entry.matrix).invert()), elapsed);
    };
    /** Refresh the eye position before claiming wrecks and process hits before drawing. */
    function begin(camera: Camera, night: number, time: number) {
      fleet.begin(camera, night);
      elapsed = time;
      hits.drain(apply);
    }
    /** Only the last mounted fleet releases the shared GPU resources. */
    function mount() {
      pool.users++;
      const stop = hits.listen();
      return () => {
        stop();
        fleet.dispose();
        if (--pool.users === 0) pool.wreckage.dispose();
      };
    }
    return { fleet, roster, wreckage: pool.wreckage, begin, mount };
  }, [gltf, kind, room, createRoster]);
  useEffect(session.mount, [session]);
  return session;
}
