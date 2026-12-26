import { Euler, type Object3D, Quaternion, Vector3 } from "three";
import { create } from "zustand";

import { type CarId, type CarMod, type CarState, useGame } from "@arraona/shared";

import { cockpits } from "../cabin";
import { pieces } from "./geometry";

type Point = readonly [x: number, y: number, z: number];

/** Gear lever: turns about `pivot`, with the knob's centre `arm` away from it in neutral. */
interface Lever {
  pivot: Vector3;
  arm: Vector3;
}

type PedalName = "clutch" | "brake" | "throttle";

/** Hangs from `pivot`. `arm` leads from there to the middle of its face, at rest, and `normal` out of it to the sole. */
export interface Pedal {
  pivot: Vector3;
  arm: Vector3;
  normal: Vector3;
  /** Radians from the top to the floor. */
  travel: number;
}

export interface CarFittings {
  /** Eyes of the driver, looking along -z. */
  eye: Point;
  cockpitPitch?: number;
  /** Lens of the bonnet view, just ahead of the windscreen. */
  bonnet: Point;
  seat: {
    /** Midpoint of the hip joints. */
    hip: Point;
    /** Centre of the steering wheel; its top leans away from the driver by wheelTilt radians. */
    wheel: Point;
    wheelTilt: number;
    /** From the steering axis to the middle of the rim. */
    wheelRadius: number;
    /** Diameter of the rim's tube. */
    rimThickness: number;
    /** From `wheel` to the plane of the rim, along the axis towards the driver. */
    rimOffset: number;
    /** Steering wheel angle over road wheel angle. */
    ratio: number;
  };
  /** Centre of the gear knob in neutral; null without one in reach. */
  gearKnob: Point | null;
  /** What her right hand and her feet work; null until the model has loaded, or if it has none. */
  lever: Lever | null;
  pedals: Record<PedalName, Pedal> | null;
  /** Forward gears, for the gate on the knob. */
  gears: number;
  /** Right-hand headlight; the left one mirrors it. */
  lamp: Point;
  /** Full scale of the dials. */
  maxKmh: number;
  maxRpm: number;
  /** Width of the rear tyres over that of the front ones. */
  rearTyre: number;
  /** Mouth of every visible tailpipe and the way it points. */
  exhausts: readonly { position: Point; direction: Point }[];
}

const BACKWARDS: Point = [0, 0, 1];

export const MODELS: Record<CarId, string> = { vallesa: "/models/car.glb", garbi: "/models/garbi.glb" };

/** Driver and equipment anchors in the car's frame, shared with the cabin meshes. */
export const CAR_FITTINGS: Record<CarId, CarFittings> = {
  vallesa: {
    eye: [-0.37, 1.17, 0.24],
    bonnet: [0, 1.2, -0.92],
    seat: {
      hip: [-0.37, 0.5, 0.22],
      wheel: [-0.37, 0.885, -0.195],
      wheelTilt: 0.419,
      wheelRadius: 0.18,
      rimThickness: 0.031,
      rimOffset: 0,
      ratio: 12,
    },
    gearKnob: [0, 0.677, -0.18],
    lever: null,
    pedals: null,
    gears: 5,
    lamp: [0.55, 0.784, -2.11],
    maxKmh: 200,
    maxRpm: 7000,
    rearTyre: 1,
    exhausts: [{ position: [-0.42, 0.226, 1.878], direction: BACKWARDS }],
  },
  garbi: {
    eye: [-0.37, 1.055, 0.375],
    cockpitPitch: -0.155,
    bonnet: [0, 1.06, -0.75],
    seat: {
      hip: [-0.37, 0.37, 0.42],
      wheel: [-0.37, 0.755, 0.005],
      wheelTilt: 0.419,
      wheelRadius: 0.18,
      rimThickness: 0.032,
      rimOffset: 0,
      ratio: 12,
    },
    gearKnob: [0, 0.547, 0.02],
    lever: null,
    pedals: null,
    gears: 6,
    lamp: [0.6, 0.6, -2.16],
    maxKmh: 280,
    maxRpm: 8000,
    rearTyre: 0.275 / 0.245,
    exhausts: [{ position: [0, 0.285, 2.19], direction: BACKWARDS }],
  },
};

/** Fittings of the car on screen; a new object whenever another model takes its place. */
export const usePlayerFittings = create<{ fittings: CarFittings; model: string | null }>()(() => ({
  model: null,
  fittings: CAR_FITTINGS[useGame.getState().carId],
}));

export const AXIS_X = new Vector3(1, 0, 0);
export const AXIS_Z = new Vector3(0, 0, 1);

/** Throw of the gear knob to each side of neutral, metres. */
const THROW = { across: 0.022, along: 0.03 };
const PEDAL_TRAVEL: Record<PedalName, number> = { clutch: 0.26, brake: 0.14, throttle: 0.2 };
const leverTilt = new Euler();
const controlTurn = new Quaternion();

/** How far the lever leans from neutral. */
export function leverTurn({ arm }: Lever, { across, along }: CarState["shift"], turn: Quaternion) {
  const long = arm.length();
  // Forward is -z.
  return turn.setFromEuler(leverTilt.set((-along * THROW.along) / long, 0, (-across * THROW.across) / long));
}

/** Where the gear knob is during a change and which way its shaft points, in the car's frame. */
export function gearKnobPose(lever: Lever, shift: CarState["shift"], position: Vector3, axis: Vector3) {
  axis.copy(lever.arm).applyQuaternion(leverTurn(lever, shift, controlTurn));
  position.addVectors(lever.pivot, axis);
  axis.normalize();
}

/** Middle of a pedal's face and the way it looks when pressed that far, 0-1, in the car's frame. */
export function pedalPose({ pivot, arm, normal, travel }: Pedal, pressed: number, position: Vector3, facing: Vector3) {
  controlTurn.setFromAxisAngle(AXIS_X, travel * pressed);
  position.copy(arm).applyQuaternion(controlTurn).add(pivot);
  facing.copy(normal).applyQuaternion(controlTurn);
}

/** The lever and the pedals are where the model has them. */
function readControls(scene: Object3D): Pick<CarFittings, "lever" | "pedals"> {
  const stick = scene.getObjectByName("gear_lever");
  const knob = scene.getObjectByName("gear_knob");
  const pedal = (name: PedalName): Pedal | null => {
    const node = scene.getObjectByName(`pedal_${name}`);
    const face = scene.getObjectByName(`pedal_${name}_face`);
    if (!node || !face) return null;
    return {
      pivot: node.position.clone(),
      arm: face.position.clone().sub(node.position),
      normal: AXIS_Z.clone().applyQuaternion(face.quaternion),
      travel: PEDAL_TRAVEL[name],
    };
  };
  const clutch = pedal("clutch");
  const brake = pedal("brake");
  const throttle = pedal("throttle");
  return {
    lever: stick && knob ? { pivot: stick.position.clone(), arm: knob.position.clone().sub(stick.position) } : null,
    pedals: clutch && brake && throttle ? { clutch, brake, throttle } : null,
  };
}

/** The rim is whatever lies furthest from the axis of a steering wheel. */
function measureRim(steering: Object3D) {
  const grip = steering.userData.grip;
  if (grip) {
    const { wheelRadius, rimThickness, rimOffset } = grip;
    return { wheelRadius, rimThickness, rimOffset };
  }
  const list = pieces([steering], steering);
  const p = new Vector3();
  const each = (visit: (radius: number, z: number) => void) => {
    for (const { mesh, matrix } of list) {
      const { position } = mesh.geometry.attributes;
      for (let i = 0; i < position!.count; i++) {
        p.fromBufferAttribute(position!, i).applyMatrix4(matrix);
        visit(Math.hypot(p.x, p.y), p.z);
      }
    }
  };
  let outer = 0;
  each((radius) => (outer = Math.max(outer, radius)));
  let back = Infinity;
  let front = -Infinity;
  each((radius, z) => {
    if (radius < outer * 0.88) return;
    back = Math.min(back, z);
    front = Math.max(front, z);
  });
  const rimThickness = front - back;
  return { wheelRadius: outer - rimThickness / 2, rimThickness, rimOffset: (front + back) / 2 };
}

function instrumentLimits(scene: Object3D, base: CarFittings) {
  const dials = scene.userData.dials;
  return { maxKmh: dials?.maxKmh ?? base.maxKmh, maxRpm: dials?.maxRpm ?? base.maxRpm };
}

/** A mod says where things are with named points in its model; what it leaves out it shares with its base. */
function readFittings(scene: Object3D, base: CarFittings, { dynamics, id }: CarMod): CarFittings {
  const point = (name: string): Point | null => {
    const node = scene.getObjectByName(name);
    return node ? [node.position.x, node.position.y, node.position.z] : null;
  };
  const cockpit = cockpits[id];
  const steering = scene.getObjectByName("steering_wheel");
  const facing = steering ? AXIS_Z.clone().applyQuaternion(steering.quaternion) : null;
  const exhausts: { position: Point; direction: Point }[] = [];
  for (let position = point("exhaust_0"); position; position = point(`exhaust_${exhausts.length}`))
    exhausts.push({ position, direction: BACKWARDS });
  return {
    ...base,
    eye: cockpit?.eye ?? point("driver_eye") ?? base.eye,
    cockpitPitch: cockpit?.pitch ?? -0.087,
    bonnet: cockpit?.bonnet ?? point("bonnet_eye") ?? base.bonnet,
    seat: {
      ...base.seat,
      hip: point("driver_hip") ?? base.seat.hip,
      wheel: point("steering_wheel") ?? base.seat.wheel,
      wheelTilt: facing ? Math.atan2(facing.y, facing.z) : base.seat.wheelTilt,
      ...(steering && measureRim(steering)),
    },
    gearKnob: point("gear_knob"),
    ...readControls(scene),
    gears: dynamics?.gearbox?.gears.length ?? base.gears,
    ...instrumentLimits(scene, base),
    lamp: point("lamp") ?? base.lamp,
    rearTyre: 1,
    exhausts,
  };
}

/** Measure moving controls on the loaded scene and retain base anchors missing from mods. */
export function resolveFittings(scene: Object3D, id: CarId, mod: CarMod | null): CarFittings {
  const base = CAR_FITTINGS[id];
  return mod ? readFittings(scene, base, mod) : { ...base, ...readControls(scene) };
}
