import { BufferGeometry, Color, Matrix4, Mesh, MeshStandardMaterial, type Object3D } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

import * as Engine from "@arraona/engine";
import { type TrafficCar } from "@arraona/shared";
import { groundHeight } from "~/shared/world";

import type { Fleet } from "./renderer";

export const LIGHT_URL = "/models/car-parked.glb";

export interface ParkedCar {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Radians, Euler order YXZ with the heading; pitch is nose up. */
  pitch?: number;
  roll?: number;
  paint: string;
  /** On while something pushes it about: its pose changes. */
  loose?: boolean;
}

export const SILHOUETTES = ["compact", "family", "van"] as const;
/** Three compacts and two family cars for each van. */
const MIX = [0, 1, 0, 2, 1, 0] as const;
const PLATE_COUNT = 12;
export interface Entry extends Engine.Wreckable {
  seed: number;
  /** FL, FR, RL, RR. */
  wheels: [Matrix4, Matrix4, Matrix4, Matrix4];
  wheelsDirty: boolean;
  poseId: number;
  spin: number;
  steer: number;
}

/** The same seed always gives the same car. */
export function createEntry(seed: number, parked: boolean): Entry {
  return {
    seed,
    parked,
    silhouette: MIX[seed % MIX.length]!,
    plate: (seed * 7) % PLATE_COUNT,
    matrix: new Matrix4(),
    wheels: [new Matrix4(), new Matrix4(), new Matrix4(), new Matrix4()],
    wheelsDirty: true,
    poseId: 0,
    spin: 0,
    steer: 0,
    color: new Color(),
    brake: 0,
    left: 0,
    right: 0,
    wreck: null,
  };
}

/** Resolve a named mesh in the shared low-detail GLB. */
export function lightMesh(scene: Object3D, name: string) {
  const node = scene.getObjectByName(name);
  if (!(node instanceof Mesh)) throw new Error(`${LIGHT_URL} has no mesh ${name}`);
  return node as Mesh<BufferGeometry, MeshStandardMaterial>;
}

/** Of a light model, front and rear. */
export function axlesOf(scene: Object3D, name: string): [number, number] {
  const [front, rear] = lightMesh(scene, name).userData.axles as [number, number];
  // Blender's forward is +y, ours is -z.
  return [-front, -rear];
}
/** One pool for the street, whoever the cars belong to. */
const pools = new WeakMap<GLTF, { wreckage: Engine.Wreckage; users: number }>();

/** Reuse the same wreckage across traffic and parked cars loading the same model. */
export function wreckagePool(gltf: GLTF, fleet: Fleet) {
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
/** Nobody parks with the wheels dead straight. */
export function placeParked(fleet: Fleet, entry: Entry, { x, y, z, heading, pitch = 0, roll = 0 }: ParkedCar) {
  fleet.place(entry, x, y, z, heading, pitch, roll, (entry.seed % 97) * 1.7, (((entry.seed * 37) % 11) - 5) * 0.045);
}

/** Apply brake and indicator state using the current blink phase. */
export function updateTrafficSignals(entry: Entry, car: TrafficCar, flash: number) {
  entry.brake = car.braking ? 1 : 0;
  entry.left = car.hazards || car.indicator === 1 ? flash : 0;
  entry.right = car.hazards || car.indicator === -1 ? flash : 0;
}
