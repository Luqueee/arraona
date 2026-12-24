import { headlights } from "./headlights";
import { useFrame, useLoader } from "@react-three/fiber";
import { Component, type ReactNode, Suspense, useDeferredValue, useEffect, useLayoutEffect, useMemo } from "react";
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  type Camera,
  CanvasTexture,
  Color,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  MathUtils,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  type Object3D,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  Sphere,
  type SpotLight,
  SRGBColorSpace,
  type Texture,
  Vector3,
  Vector4,
} from "three";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { create } from "zustand";
import {
  CAR,
  type CarId,
  type CarMod,
  CARS,
  type CarSize,
  type CarState,
  type TrafficCar,
  useGame,
} from "@arraona/shared";
import { useRace, animateWalkers, useWalk } from "~/shared/network";
import { CharacterVisual, Driver } from "../character/character-visual";
import { onRestoreStreet } from "@arraona/simulation";
import { drawRadioScreen, onRadioScreen } from "~/shared/radio";
import { groundHeight } from "~/shared/world";
import * as Engine from "@arraona/engine";
import { useMods } from "./mods";

const LIGHT_URL = "/models/car-parked.glb";

type Point = readonly [x: number, y: number, z: number];

/** Gear lever: turns about `pivot`, with the knob's centre `arm` away from it in neutral. */
export interface Lever {
  pivot: Vector3;
  arm: Vector3;
}

export type PedalName = "clutch" | "brake" | "throttle";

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

const MODELS: Record<CarId, string> = { vallesa: "/models/car.glb", garbi: "/models/garbi.glb" };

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
    lamp: [0.62, 0.74, -1.98],
    maxKmh: 200,
    maxRpm: 7000,
    rearTyre: 1,
    exhausts: [{ position: [-0.42, 0.226, 1.878], direction: BACKWARDS }],
  },
  garbi: {
    eye: [-0.37, 1.105, 0.375],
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
export const usePlayerFittings = create<{ fittings: CarFittings }>()(() => ({
  fittings: CAR_FITTINGS[useGame.getState().carId],
}));

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Z = new Vector3(0, 0, 1);

/** Throw of the gear knob to each side of neutral, metres. */
const THROW = { across: 0.022, along: 0.03 };
const PEDAL_TRAVEL: Record<PedalName, number> = { clutch: 0.26, brake: 0.14, throttle: 0.2 };
const leverTilt = new Euler();
const controlTurn = new Quaternion();

/** How far the lever leans from neutral. */
function leverTurn({ arm }: Lever, { across, along }: CarState["shift"], turn: Quaternion) {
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

/** A mod says where things are with named points in its model; what it leaves out it shares with its base. */
function readFittings(scene: Object3D, base: CarFittings, { dynamics }: CarMod): CarFittings {
  const point = (name: string): Point | null => {
    const node = scene.getObjectByName(name);
    return node ? [node.position.x, node.position.y, node.position.z] : null;
  };
  const steering = scene.getObjectByName("steering_wheel");
  const facing = steering ? AXIS_Z.clone().applyQuaternion(steering.quaternion) : null;
  const exhausts: { position: Point; direction: Point }[] = [];
  for (let position = point("exhaust_0"); position; position = point(`exhaust_${exhausts.length}`))
    exhausts.push({ position, direction: BACKWARDS });
  return {
    ...base,
    eye: point("driver_eye") ?? base.eye,
    cockpitPitch: -0.087,
    bonnet: point("bonnet_eye") ?? base.bonnet,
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
    lamp: point("lamp") ?? base.lamp,
    rearTyre: 1,
    exhausts,
  };
}

/** Dials sweep 260 degrees, starting at the lower left. */
const DIAL_START = MathUtils.degToRad(130);
const DIAL_SWEEP = MathUtils.degToRad(260);
const NEEDLES = ["needle_speed", "needle_rpm", "needle_boost"] as const;
/** Full scale of the boost gauge, bar. */
const MAX_BOOST = 1.2;

/** Strength of the fine surface grain, for materials seen from the driver's seat. */
const GRAIN: Record<string, number> = {
  carpet: 0.7,
  fabric: 0.5,
  fabric_light: 0.5,
  cabin: 0.16,
  dash: 0.2,
  leather: 0.3,
  headliner: 0.18,
};

/** Trim that only the cabin has. The eye settles on the street, so next to it a true cabin would be a black hole:
 * it gets this many times its share of daylight. */
const CABIN = ["dash", "cabin", "leather", "stitch", "fabric", "fabric_light", "carpet", "headliner"];
const CABIN_LIGHT = 3.4;
/** Light the instruments shed on the cabin with the headlights on. Next to daylight it does not show. */
const BACKLIGHT = 0.02;

/** Colour of the light given off by each lamp and its strength; update() moves some of them. */
const GLOW: Record<string, readonly [color: string, intensity: number]> = {
  lamp_head: ["#fff1dc", 1.2],
  lamp_beam: ["#fff1dc", 0],
  lamp_tail: ["#ff1408", 0.1],
  lamp_brake: ["#ff1408", 0],
  lamp_reverse: ["#fff6ea", 0],
  gauge_ink: ["#cdd3da", 0.35],
  gauge_speed: ["#cdd3da", 0.35],
  gauge_rpm: ["#cdd3da", 0.35],
  gauge_boost: ["#cdd3da", 0.35],
  needle: ["#e8500f", 0.5],
  screen: ["#ffffff", 0.7],
};

/** Opacity of the see-through materials and the strength of their reflections, which stay however clear the pane is.
 * In drawing order: panes seen from inside the car lie behind the ones seen from outside. */
const PANES: Record<string, readonly [opacity: number, reflection: number]> = {
  glass_inside: [0.03, 0.8],
  glass: [0.34, 0.8],
  lens_clear: [0.1, 0.45],
  lens_red: [0.62, 0.45],
};
const LIT_INK = Object.keys(GLOW).filter((name) => name.startsWith("gauge_"));
const PANE_ORDER = Object.keys(PANES);

/** Nodes the cabin moves without a mesh of their own: the vertices know which one they belong to and how far they follow. */
const CONTROLS = ["gear_lever", "gear_boot", "pedal_clutch", "pedal_brake", "pedal_throttle"] as const;

type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];

/** Light that reaches a point the sky does not, bounced off everything around it. */
const BOUNCE = 0.6;

/** The environment's façades are bare walls. Real ones, with their windows, balconies and shade, reflect far less light. */
const STREET = `vec3 mirrored = inverseTransformDirection( reflect( - geometryViewDir, geometryClearcoatNormal ), viewMatrix );
clearcoatSpecularIndirect *= mix( 0.3, 1.0, smoothstep( 0.1, 0.6, mirrored.y ) );`;

/** aSky is the share of sky each point sees: it dims ambient light, never sunlight. */
const shelter = (open: string) => `float open = ${open};
reflectedLight.indirectDiffuse *= open;
reflectedLight.indirectSpecular *= open;
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= smoothstep( 0.05, 0.6, open );
#endif`;
const OUTSIDE = `mix( ${BOUNCE.toFixed(2)}, 1.0, vSky )`;

function createPaint(flakes: DataTexture) {
  const paint = new MeshPhysicalMaterial({
    metalness: 0.55,
    roughness: 0.3,
    clearcoat: 1,
    clearcoatRoughness: 0.025,
    normalMap: flakes,
  });
  paint.normalScale.set(0.22, 0.22);
  paint.onBeforeCompile = (shader: Shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute float aSky;
varying float vSky;
varying vec3 vSpot;
${Engine.HURT_VERTEX.common}`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vSky = aSky;
vSpot = position;
${Engine.HURT_VERTEX.begin}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying float vSky;
varying vec3 vSpot;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}`,
      )
      .replace(
        "#include <color_fragment>",
        `float bare = bareMetal();
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.125, 0.12 ), bare );`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix( roughness, 0.55, bare );")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = creased( normal );")
      .replace("#include <clearcoat_normal_fragment_begin>", "vec3 clearcoatNormal = creased( nonPerturbedNormal );")
      .replace(
        "#include <lights_physical_fragment>",
        "#include <lights_physical_fragment>\nmaterial.clearcoat *= 1.0 - bare;",
      )
      .replace("#include <aomap_fragment>", `${shelter(OUTSIDE)}\n${STREET}`);
  };
  paint.customProgramCacheKey = () => "car-paint";
  return paint;
}

/** The plain materials of one car as shader tables, so that everything rigid and opaque is a single draw call. */
class Palette {
  readonly names: string[] = [];
  /** Colour and roughness. */
  readonly tint: { value: Vector4[] } = { value: [] };
  /** Metalness, grain (-1 marks what is on the page) and cabin light for solid parts; opacity, reflection for panes. */
  readonly finish: { value: Vector3[] } = { value: [] };
  readonly glow: { value: Color[] } = { value: [] };
  /** Pose of each of CONTROLS against its place at rest. */
  readonly moves: { value: Matrix4[] } = { value: CONTROLS.map(() => new Matrix4()) };
  readonly backlight = { value: 0 };
  private readonly lamps = new Map<string, { color: Color; shown: Color }>();

  index(material: MeshStandardMaterial) {
    const { name, color, roughness, metalness } = material;
    const known = this.names.indexOf(name);
    if (known >= 0) return known;
    const [lamp, intensity] = GLOW[name] ?? ["#000000", 0];
    const shown = new Color(lamp).multiplyScalar(intensity);
    if (name in GLOW) this.lamps.set(name, { color: new Color(lamp), shown });
    const pane = PANES[name];
    this.tint.value.push(new Vector4(color.r, color.g, color.b, roughness));
    this.finish.value.push(
      pane
        ? new Vector3(...pane, 0)
        : new Vector3(metalness, name in PAGE ? -1 : (GRAIN[name] ?? 0), CABIN.includes(name) ? CABIN_LIGHT : 0),
    );
    this.glow.value.push(shown);
    return this.names.push(name) - 1;
  }

  light(name: string, intensity: number) {
    const lamp = this.lamps.get(name);
    if (lamp) lamp.shown.copy(lamp.color).multiplyScalar(intensity);
  }

  private bind(shader: Shader) {
    shader.uniforms.uTint = this.tint;
    shader.uniforms.uFinish = this.finish;
    shader.uniforms.uGlow = this.glow;
    shader.uniforms.uMove = this.moves;
    shader.uniforms.uBacklight = this.backlight;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
uniform vec4 uTint[ ${this.names.length} ];
uniform vec3 uFinish[ ${this.names.length} ];
uniform vec3 uGlow[ ${this.names.length} ];
uniform mat4 uMove[ ${CONTROLS.length} ];
// Row of the tables; which control it moves with, from 1 up; how far it follows, 0-255.
attribute vec4 aPart;
attribute float aSky;
varying vec4 vTint;
varying vec3 vFinish;
varying vec3 vGlow;
varying vec3 vSpot;
varying vec2 vPartUv;
varying float vSky;
${Engine.HURT_VERTEX.common}`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
mat4 control = uMove[ max( int( aPart.y + 0.5 ) - 1, 0 ) ];
if ( aPart.y > 0.5 ) objectNormal = normalize( mix( objectNormal, mat3( control ) * objectNormal, aPart.z / 255.0 ) );`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
if ( aPart.y > 0.5 ) transformed = mix( transformed, ( control * vec4( transformed, 1.0 ) ).xyz, aPart.z / 255.0 );
int part = int( aPart.x + 0.5 );
vTint = uTint[ part ];
vFinish = uFinish[ part ];
vGlow = uGlow[ part ];
vSpot = position;
vPartUv = uv;
vSky = aSky;
${Engine.HURT_VERTEX.begin}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform sampler2D uPage;
uniform float uBacklight;
varying vec4 vTint;
varying vec3 vFinish;
varying vec3 vGlow;
varying vec3 vSpot;
varying vec2 vPartUv;
varying float vSky;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vTint.w;");
  }

  /** Call once every part has its index. A normal map applies where the UVs run; elsewhere they are constant. */
  solid(page: CanvasTexture, normalMap: Texture | null) {
    const material = new MeshStandardMaterial({ normalMap });
    material.onBeforeCompile = (shader: Shader) => {
      this.bind(shader);
      shader.uniforms.uPage = { value: page };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `vec3 page = texture2D( uPage, vPartUv ).rgb;
// Broken lamps are black holes; what is scraped outside the cabin turns grey.
diffuseColor.rgb = ( vFinish.y < 0.0 ? page * 0.8 : vTint.rgb ) * ( 1.0 - 0.8 * vHurt.z );
if ( vFinish.z == 0.0 ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.16 ), 0.8 * bareMetal() );`,
        )
        .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vFinish.x;")
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
vec3 cell = vSpot * 850.0;
// Fades out once a grain is smaller than a pixel.
float graininess = vFinish.y * 2.0 * ( 1.0 - smoothstep( 0.4, 1.1, length( fwidth( cell ) ) ) );
if ( graininess > 0.0 ) normal = normalize( normal + graininess * grainAt( cell ) );`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          "totalEmissiveRadiance = vGlow * ( vFinish.y < 0.0 ? page : vec3( 1.0 ) ) * ( 1.0 - vHurt.z );",
        )
        .replace(
          "#include <aomap_fragment>",
          `${shelter(`max( vFinish.z, 1.0 ) * ${OUTSIDE}`)}
if ( vFinish.z > 0.0 ) reflectedLight.indirectDiffuse += uBacklight * diffuseColor.rgb;`,
        );
    };
    material.customProgramCacheKey = () => `car-solid-${this.names.length}`;
    return material;
  }

  panes() {
    const material = new MeshStandardMaterial({
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      metalness: 0,
    });
    material.onBeforeCompile = (shader: Shader) => {
      this.bind(shader);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `diffuseColor = vec4( vTint.rgb, vFinish.x );
if ( vHurt.z > 0.01 ) diffuseColor = mix( diffuseColor, vec4( 0.7, 0.76, 0.76, 0.85 ), cracked( vHurt.z ).x * smoothstep( 0.05, 0.4, vHurt.z ) );`,
        )
        .replace(
          "#include <opaque_fragment>",
          `totalSpecular *= vFinish.y;
float glint = min( 1.0, max( totalSpecular.r, max( totalSpecular.g, totalSpecular.b ) ) );
gl_FragColor = vec4( totalDiffuse * diffuseColor.a + totalSpecular, diffuseColor.a + ( 1.0 - diffuseColor.a ) * glint * 0.6 );`,
        )
        .replace("#include <premultiplied_alpha_fragment>", "");
    };
    material.customProgramCacheKey = () => `car-panes-${this.names.length}`;
    return material;
  }
}

interface Piece {
  mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  /** From the mesh to the frame of the merged geometry. */
  matrix: Matrix4;
  /** Place in CONTROLS. */
  control?: number;
}

/** Every mesh under `nodes`, relative to `frame` or, without one, to the car. */
function pieces(nodes: Object3D[], frame?: Object3D) {
  const list: Piece[] = [];
  const inverse = frame ? frame.matrixWorld.clone().invert() : new Matrix4();
  for (const root of nodes)
    root.traverse((node) => {
      if (node instanceof Mesh)
        list.push({ mesh: node as Piece["mesh"], matrix: inverse.clone().multiply(node.matrixWorld) });
    });
  return list;
}

/** One geometry out of many, each vertex carrying its part of the palette and its share of sky. */
function merge(list: Piece[], palette: Palette | null) {
  let vertices = 0;
  let corners = 0;
  for (const { mesh } of list) {
    vertices += mesh.geometry.attributes.position!.count;
    corners += mesh.geometry.index!.count;
  }
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const sky = new Uint8Array(vertices);
  const part = new Uint8Array(vertices * 4);
  const index = new Uint32Array(corners);
  const p = new Vector3();
  const turn = new Matrix3();
  let v = 0;
  let c = 0;
  for (const { mesh, matrix, control } of list) {
    const { attributes, index: source } = mesh.geometry;
    const { position: from, normal: facing, uv, color } = attributes;
    const slot = palette ? palette.index(mesh.material) : 0;
    // Mirrors show the street behind, whatever stands in front of them.
    const open = mesh.material.name === "mirror";
    const [left, top, wide, high] = PAGE[mesh.material.name] ?? [0, 0, PAGE_WIDTH, PAGE_HEIGHT];
    turn.getNormalMatrix(matrix);
    // The boot is held at its foot and follows the lever at its neck.
    const boot = control !== undefined && CONTROLS[control] === "gear_boot";
    if (boot) mesh.geometry.computeBoundingBox();
    const foot = mesh.geometry.boundingBox?.min.y ?? 0;
    const neck = mesh.geometry.boundingBox?.max.y ?? 1;
    for (let i = 0; i < source!.count; i++) index[c++] = v + source!.getX(i);
    for (let i = 0; i < from!.count; i++, v++) {
      p.fromBufferAttribute(from!, i)
        .applyMatrix4(matrix)
        .toArray(position, v * 3);
      p.fromBufferAttribute(facing!, i)
        .applyNormalMatrix(turn)
        .toArray(normal, v * 3);
      uvs[v * 2] = (left + uv!.getX(i) * wide) / PAGE_WIDTH;
      uvs[v * 2 + 1] = (top + uv!.getY(i) * high) / PAGE_HEIGHT;
      sky[v] = open || !color ? 255 : Math.round(color.getX(i) * 255);
      part[v * 4] = slot;
      if (control === undefined) continue;
      part[v * 4 + 1] = control + 1;
      part[v * 4 + 2] = boot ? Math.round((255 * (from!.getY(i) - foot)) / (neck - foot)) : 255;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setAttribute("aSky", new BufferAttribute(sky, 1, true));
  geometry.setAttribute("aPart", new BufferAttribute(part, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

/** The pixels are identical for every car; each texture still has its own GPU lifetime. */
let flakePixels: Uint8Array | undefined;

/** Normal map of tiny randomly tilted flakes, seen under the clear coat. */
function flakeTexture() {
  const size = 256;
  if (!flakePixels) {
    const data = new Uint8Array(size * size * 4);
    let seed = 1;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 128 + (random() - 0.5) * 150;
      data[i + 1] = 128 + (random() - 0.5) * 150;
      data[i + 2] = 235;
      data[i + 3] = 255;
    }
    flakePixels = data;
  }
  const texture = new DataTexture(flakePixels, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  // The body's UVs are in metres: one tile covers 14 cm.
  texture.repeat.set(7, 7);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

const PAGE_WIDTH = 2048;
const PAGE_HEIGHT = 1088;
/** Where the page holds what is written on the dashboard, by material: x, y, width, height in pixels. */
const PAGE: Record<string, readonly [x: number, y: number, width: number, height: number]> = {
  gauge_speed: [0, 0, 680, 680],
  gauge_rpm: [684, 0, 680, 680],
  gauge_boost: [1368, 0, 680, 680],
  screen: [0, 690, 768, 392],
  gate: [772, 690, 392, 392],
};

/** A dial over the sweep of its needle, `minor` marks to each figure; those from `red` on are in red. */
function drawDial(
  g: CanvasRenderingContext2D,
  kind: string,
  figures: string[],
  minor: number,
  size: number,
  unit: string,
  red: number,
) {
  const [x, y, width] = PAGE[kind]!;
  const half = width / 2;
  // The model's face reaches two hundredths past the scale.
  const r = half / 1.02;
  const marks = (figures.length - 1) * minor;
  g.save();
  g.translate(x + half, y + half);
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let i = 0; i <= marks; i++) {
    const major = i % minor === 0;
    const angle = -DIAL_START + (DIAL_SWEEP * i) / marks;
    g.save();
    g.rotate(angle);
    g.fillStyle = i < red ? "#f2f5f8" : "#ff4a1c";
    const w = r * (major ? 0.036 : 0.02);
    g.fillRect(-w / 2, -r * 0.97, w, r * (major ? 0.13 : 0.07));
    g.restore();
    if (!major) continue;
    const figure = figures[i / minor]!;
    const at = r * (figure.length === 1 ? 0.67 : 0.63);
    g.fillStyle = "#f2f5f8";
    g.font = `600 ${size * r}px system-ui, sans-serif`;
    g.fillText(figure, Math.sin(angle) * at, -Math.cos(angle) * at);
  }
  g.fillStyle = "#b9c2ca";
  g.font = `500 ${0.17 * r}px system-ui, sans-serif`;
  g.fillText(unit, 0, r * 0.45);
  g.restore();
}

/** The gate engraved on top of the gear knob: two gears to a slot, reverse in the last one. */
function drawGate(g: CanvasRenderingContext2D, gears: number) {
  const [x, y, size] = PAGE.gate!;
  const slots = Math.floor(gears / 2) + 1;
  const pitch = size * 0.19;
  const reach = size * 0.17;
  const left = (-(slots - 1) / 2) * pitch;
  g.save();
  g.translate(x + size / 2, y + size / 2);
  g.strokeStyle = g.fillStyle = "#e6e9ec";
  g.lineWidth = size * 0.022;
  g.lineCap = "round";
  g.font = `700 ${size * 0.125}px system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.beginPath();
  g.moveTo(left, 0);
  g.lineTo(-left, 0);
  for (let gear = 1; gear <= gears + 1; gear++) {
    // An even number of gears leaves the last slot to reverse alone, at the back.
    const last = gear > gears;
    const at = left + (last ? slots - 1 : Math.floor((gear - 1) / 2)) * pitch;
    const side = last || gear % 2 === 0 ? 1 : -1;
    g.moveTo(at, 0);
    g.lineTo(at, side * reach);
    g.fillText(last ? "R" : `${gear}`, at, side * (reach + size * 0.1));
  }
  g.stroke();
  g.restore();
}

/** Everything written in the cabin but the radio's display. */
function dashboardPage({ maxKmh, maxRpm, gears }: CarFittings) {
  const canvas = document.createElement("canvas");
  canvas.width = PAGE_WIDTH;
  canvas.height = PAGE_HEIGHT;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#0a0b0c";
  g.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  const step = maxKmh > 220 ? 40 : 20;
  const scale = (count: number, figure: (i: number) => string) =>
    Array.from({ length: count + 1 }, (_, i) => figure(i));
  drawDial(
    g,
    "gauge_speed",
    scale(maxKmh / step, (i) => `${i * step}`),
    step / 10,
    step > 20 ? 0.185 : 0.155,
    "km/h",
    Infinity,
  );
  drawDial(g, "gauge_rpm", scale(maxRpm / 1000, String), 2, 0.27, "x1000", maxRpm / 500 - 2);
  drawDial(
    g,
    "gauge_boost",
    scale(3, (i) => (i ? ((i * MAX_BOOST) / 3).toFixed(1) : "0")),
    2,
    0.21,
    "bar",
    6,
  );
  drawGate(g, gears);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 8;
  return texture;
}

/** Trim that lies behind painted panels, on top of what only the cabin has. */
const UNDER = [...CABIN, "shell"];

function stuffOf(name: string): Engine.Stuff {
  if (name === "paint") return "skin";
  if (name.startsWith("glass")) return "glass";
  if (name.startsWith("lens_") && name in PANES) return "lens";
  if (name.startsWith("lamp_") && name !== "lamp_housing" && name !== "lamp_red_dash") return "lamp";
  return UNDER.includes(name) ? "under" : "trim";
}

/** One driven car. Everything rigid is merged by the way it is drawn; only what turns has a mesh of its own. */
class CarRig {
  /** The car and what has fallen off it. */
  readonly scene = new Group();
  readonly bodywork: Engine.Bodywork;
  private readonly root = new Group();
  private readonly detail = new Group();
  private readonly distant?: { body: Group; wheel: BufferGeometry; nearWheel: BufferGeometry };
  private readonly flakes = flakeTexture();
  private readonly page: CanvasTexture;
  private readonly palette = new Palette();
  private readonly paneTable = new Palette();
  private readonly materials: Material[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly wheels: InstancedMesh;
  /** Left, then right; a model may have none. */
  private readonly calipers: InstancedMesh[][];
  /** FL, FR, RL, RR. */
  private readonly hubs: Vector3[];
  private readonly steering: Pivot[];
  /** In the order of NEEDLES; each list is empty when the dashboard lacks that dial. */
  private readonly needles: Pivot[][];
  private readonly turn = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly at = new Vector3();
  private readonly stretch = new Vector3(1, 1, 1);
  private readonly matrix = new Matrix4();
  private readonly before = new Vector3();
  private readonly velocity = new Vector3();
  private readonly beams: SpotLight[];
  private readonly paint: MeshPhysicalMaterial;
  private painted = "";

  constructor(
    source: Object3D,
    private readonly fittings: CarFittings,
    model: string,
    size: CarSize,
  ) {
    source.updateMatrixWorld(true);
    this.page = dashboardPage(fittings);
    const find = (name: string) => {
      const node = source.getObjectByName(name);
      if (!node) throw new Error(`${model} has no node ${name}`);
      return node;
    };
    const { palette, paneTable } = this;
    // Mods may come without some parts, or with several in one node.
    const present = (names: string[]) =>
      names.map((name) => source.getObjectByName(name)).filter((node) => node !== undefined);
    const fixed = pieces(present(["body", "interior", "light_head", "light_tail", "light_brake", "light_reverse"]));
    CONTROLS.forEach((name, control) => {
      for (const piece of pieces(present([name]))) fixed.push({ ...piece, control });
    });
    const isPaint = ({ mesh }: Piece) => mesh.material.name === "paint";
    const glass = pieces([find("glass")]);
    const rank = ({ mesh }: Piece) => PANE_ORDER.indexOf(mesh.material.name);
    glass.sort((a, b) => rank(a) - rank(b));

    const body = merge(fixed.filter(isPaint), null);
    const rest = merge(
      fixed.filter((piece) => !isPaint(piece)),
      palette,
    );
    const panes = merge(glass, paneTable);
    const moving = (node: Object3D) => ({ node, geometry: merge(pieces([node], node), palette) });
    const steering = present(["steering_wheel"]).map(moving);
    const needles = NEEDLES.map((name) => present([name]).map(moving));
    const rollingGeometry = (node: Object3D) => {
      const parts = pieces([node], node);
      const bounds = new Box3();
      const box = new Box3();
      for (const { mesh, matrix } of parts) {
        const geometry = mesh.geometry;
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        bounds.union(box.copy(geometry.boundingBox!).applyMatrix4(matrix));
      }
      const fit = Engine.wheelFit(bounds, size.wheelRadius);
      for (const part of parts) part.matrix.premultiply(fit);
      return merge(parts, palette);
    };
    const wheelNode = find("wheel_FR");
    const wheel = { node: wheelNode, geometry: rollingGeometry(wheelNode) };
    const calipers = ["caliper_FL", "caliper_FR"].map((name) => present([name]).map(moving));
    const caster = merge(pieces([find("shadow")]), null);
    const distantBody = pieces(present(["distant"]));
    const distantWheel = source.getObjectByName("distant_wheel");
    const lod =
      distantBody.length && distantWheel
        ? {
            paint: merge(distantBody.filter(isPaint), null),
            trim: merge(
              distantBody.filter((piece) => !isPaint(piece)),
              palette,
            ),
            wheel: rollingGeometry(distantWheel),
          }
        : null;

    // The tables are complete, so the shaders can be sized to them.
    let tread: Texture | null = null;
    wheel.node.traverse((node) => {
      if (node instanceof Mesh) tread ??= (node.material as MeshStandardMaterial).normalMap;
    });
    this.paint = createPaint(this.flakes);
    const solid = palette.solid(this.page, null);
    const rolling = palette.solid(this.page, tread);
    const clear = paneTable.panes();
    // Only the shadow maps ever see it.
    const unseen = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide });
    this.materials.push(this.paint, solid, rolling, clear, unseen);

    this.root.add(this.detail);
    const add = <T extends Mesh>(mesh: T, receives = true, parent = this.detail) => {
      mesh.receiveShadow = receives;
      this.geometries.push(mesh.geometry);
      parent.add(mesh);
      return mesh;
    };
    if (lod) {
      const group = new Group();
      group.visible = false;
      this.root.add(group);
      add(new Mesh(lod.paint, this.paint), true, group);
      add(new Mesh(lod.trim, solid), true, group);
      this.geometries.push(lod.wheel);
      this.distant = { body: group, wheel: lod.wheel, nearWheel: wheel.geometry };
    }
    add(new Mesh(body, this.paint));
    add(new Mesh(rest, solid));
    add(new Mesh(panes, clear), false);
    add(new Mesh(caster, unseen), false, this.root).castShadow = true;
    this.scene.add(this.root);
    const pose = ({ node, geometry }: { node: Object3D; geometry: BufferGeometry }) => {
      const mesh = add(new Mesh(geometry, solid));
      mesh.position.copy(node.position);
      mesh.quaternion.copy(node.quaternion);
      return mesh;
    };
    const pivot = (parts: { node: Object3D; geometry: BufferGeometry }[]): Pivot[] =>
      parts.map((part) => {
        const mesh = pose(part);
        return { mesh, rest: mesh.quaternion.clone() };
      });
    this.steering = pivot(steering);
    this.needles = needles.map(pivot);

    this.hubs = ["FL", "FR", "RL", "RR"].map((corner) => find(`wheel_${corner}`).position.clone());
    this.wheels = add(new InstancedMesh(wheel.geometry, rolling, 4), true, this.root);
    this.calipers = calipers.map((side) => side.map(({ geometry }) => add(new InstancedMesh(geometry, solid, 2))));
    for (const mesh of [this.wheels, ...this.calipers.flat()]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      // Its bounds are taken before the wheels are in place.
      mesh.frustumCulled = false;
    }

    const named = ({ names }: Palette, geometry: BufferGeometry) => {
      const { array } = geometry.attributes.aPart!;
      return (vertex: number) => stuffOf(names[array[vertex * 4]!]!);
    };
    const layers: (Engine.Layer & { material: Material })[] = [
      { geometry: body, stuffOf: () => "skin", material: this.paint },
      { geometry: rest, stuffOf: named(palette, rest), material: solid },
      { geometry: panes, stuffOf: named(paneTable, panes), material: clear },
      { geometry: caster, stuffOf: null, material: unseen },
    ];
    const [, eyeY, eyeZ] = fittings.eye;
    const half = size.width / 2 - 0.27;
    const keep = {
      wheels: this.hubs,
      wheelRadius: size.wheelRadius,
      halfWheel: size.wheelWidth / 2,
      cabin: { min: [-half, 0.2, eyeZ - 1.04], max: [half, eyeY + 0.12, eyeZ + 0.95] },
    } as const;
    this.bodywork = new Engine.Bodywork(
      layers.map(({ geometry }) => geometry),
      Engine.drawBlueprint(layers, keep, size.width, size.length),
      groundHeight,
      (geometry, layer) => {
        const mesh = new Mesh(geometry, layers[layer]!.material);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        this.geometries.push(geometry);
        return mesh;
      },
    );
    this.scene.add(this.bodywork.fallen);

    this.beams = headlights(this.root, fittings.lamp);
  }

  /** Paints the station again; call it whenever that changes. */
  showRadio() {
    const g = (this.page.image as HTMLCanvasElement).getContext("2d")!;
    const [x, y] = PAGE.screen!;
    g.save();
    g.translate(x, y);
    drawRadioScreen(g);
    g.restore();
    this.page.needsUpdate = true;
  }

  /** Turns the vertices of one of CONTROLS about its pivot by `turn`. */
  private move(control: number, pivot: Vector3) {
    const { turn, at, matrix } = this;
    matrix.makeRotationFromQuaternion(turn);
    at.copy(pivot).applyMatrix4(matrix).negate().add(pivot);
    this.palette.moves.value[control]!.copy(matrix).setPosition(at);
  }

  private spin(pivots: Pivot[], angle: number) {
    this.turn.setFromAxisAngle(AXIS_Z, angle);
    for (const { mesh, rest } of pivots) mesh.quaternion.multiplyQuaternions(rest, this.turn);
  }

  private point(dial: number, share: number) {
    this.spin(this.needles[dial]!, DIAL_START - DIAL_SWEEP * MathUtils.clamp(share, 0, 1));
  }

  /** @param hits what the car has run into since the last frame. */
  update(state: CarState, hits: Engine.HitLog, dt: number, camera: Camera) {
    const { palette, fittings, euler, turn, at, stretch, matrix, root, bodywork, before, velocity } = this;
    velocity.copy(before);
    before.fromArray(state.position);
    velocity.sub(before).divideScalar(-Math.max(dt, 0.001));
    // Set down somewhere else, not driven there.
    if (velocity.lengthSq() > 1e4) velocity.set(0, 0, 0);
    root.position.copy(before);
    root.quaternion.fromArray(state.quaternion);
    root.updateMatrix();
    matrix.copy(root.matrix).invert();
    hits.drain((note) => bodywork.knock(Engine.inCarFrame(note, matrix)));
    bodywork.update(dt, root.matrix, velocity);
    // Keep deformed panels even at distance. Hysteresis prevents flicker as the camera moves.
    const lod = this.distant;
    if (lod) {
      const far =
        !bodywork.damaged && camera.position.distanceToSquared(before) > (lod.body.visible ? 32 * 32 : 40 * 40);
      if (far !== lod.body.visible) {
        this.detail.visible = !far;
        lod.body.visible = far;
        this.wheels.geometry = far ? lod.wheel : lod.nearWheel;
      }
    }
    for (let i = 0; i < 4; i++) {
      const { drop, spin, steer } = state.wheels[i]!;
      const left = i % 2 === 0;
      const hub = this.hubs[i]!;
      at.set(hub.x, hub.y - drop, hub.z);
      stretch.set(1, 1, 1);
      matrix.compose(at, turn.setFromEuler(euler.set(0, steer, 0)), stretch);
      for (const mesh of this.calipers[left ? 0 : 1]!) mesh.setMatrixAt(i >> 1, matrix);
      if (i > 1) stretch.x = fittings.rearTyre;
      // The model faces -z, so rolling forward turns about -x. A left wheel is a right one turned half way round.
      const roll = spin % (Math.PI * 2);
      this.wheels.setMatrixAt(
        i,
        matrix.compose(
          at,
          turn.setFromEuler(euler.set(left ? roll : -roll, left ? steer + Math.PI : steer, 0)),
          stretch,
        ),
      );
    }
    this.wheels.instanceMatrix.needsUpdate = true;
    for (const side of this.calipers) for (const mesh of side) mesh.instanceMatrix.needsUpdate = true;
    this.spin(this.steering, state.wheels[0]!.steer * fittings.seat.ratio);
    this.point(0, (Math.abs(state.speed) * 3.6) / fittings.maxKmh);
    this.point(1, state.rpm / fittings.maxRpm);
    this.point(2, state.boost / MAX_BOOST);
    const { lever, pedals } = fittings;
    if (lever) {
      leverTurn(lever, state.shift, turn);
      this.move(0, lever.pivot);
      this.move(1, lever.pivot);
    }
    if (pedals) {
      const { clutch, brake, throttle } = pedals;
      turn.setFromAxisAngle(AXIS_X, clutch.travel * state.shift.clutch);
      this.move(2, clutch.pivot);
      turn.setFromAxisAngle(AXIS_X, brake.travel * state.brake);
      this.move(3, brake.pivot);
      turn.setFromAxisAngle(AXIS_X, throttle.travel * state.throttle);
      this.move(4, throttle.pivot);
    }

    if (state.paint !== this.painted) {
      this.painted = state.paint;
      this.paint.color.set(state.paint);
    }
    const lit = state.headlights;
    palette.light("lamp_head", lit ? 5 : 1.2);
    palette.light("lamp_beam", lit ? 18 : 0);
    palette.light("lamp_tail", lit ? 1.4 : 0.1);
    palette.light("lamp_brake", state.brake > 0.02 ? 3.5 : lit ? 0.4 : 0);
    palette.light("lamp_reverse", state.gear < 0 ? 4 : 0);
    for (const name of LIT_INK) palette.light(name, lit ? 0.9 : 0.35);
    palette.light("needle", lit ? 1 : 0.5);
    palette.backlight.value = lit ? BACKLIGHT : 0;
    // Dimmed to zero rather than hidden: changing the light count would recompile every material.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const out = lit && bodywork.damaged && bodywork.dark((x, z) => z < 0 && x * side > 0.2);
      this.beams[i]!.intensity = lit && !out ? 170 : 0;
    }
  }

  dispose() {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) {
      if (material instanceof MeshStandardMaterial) material.normalMap?.dispose();
      material.dispose();
    }
    this.page.dispose();
    for (const mesh of [this.wheels, ...this.calipers.flat()]) mesh.dispose();
    for (const beam of this.beams) beam.dispose();
  }
}

/** Something that turns about its own z axis from where the model left it. */
interface Pivot {
  mesh: Object3D;
  rest: Quaternion;
}

function DrivenCar({
  state,
  carId,
  mod,
  remote = false,
  driver,
}: {
  state: CarState;
  carId: CarId;
  mod: CarMod | null;
  remote?: boolean;
  driver?: string;
}) {
  const model = mod?.model ?? MODELS[carId];
  const { scene } = useLoader(GLTFLoader, model);
  const fittings = useMemo(
    () => (mod ? readFittings(scene, CAR_FITTINGS[carId], mod) : { ...CAR_FITTINGS[carId], ...readControls(scene) }),
    [scene, carId, mod],
  );
  const size = mod?.size ?? CARS[carId];
  const rig = useMemo(() => new CarRig(scene, fittings, model, size), [scene, fittings, model, size]);
  const hits = useMemo(() => new Engine.HitLog("player", size.mass), [size]);
  useEffect(() => (remote ? undefined : hits.listen()), [hits, remote]);
  useEffect(() => {
    if (remote) return;
    const repair = () => rig.bodywork.repair();
    const leave = [Engine.onRepairPlayerCar(repair), onRestoreStreet(repair)];
    return () => leave.forEach((stop) => stop());
  }, [rig, remote]);
  useLayoutEffect(() => {
    if (!remote) usePlayerFittings.setState({ fittings });
  }, [fittings, remote]);
  useEffect(() => {
    if (remote) return () => rig.dispose();
    rig.showRadio();
    const leave = onRadioScreen(() => rig.showRadio());
    return () => {
      leave();
      rig.dispose();
    };
  }, [rig, remote]);
  useFrame(({ camera }, dt) => rig.update(state, hits, dt, camera));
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

/** Shows another car when a mod's model is missing or cannot be used. */
class ModBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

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

const SILHOUETTES = ["compact", "family", "van"] as const;
/** Three compacts and two family cars for each van. */
const MIX = [0, 1, 0, 2, 1, 0] as const;
const PLATE_COUNT = 12;
/** Metres up to which a car keeps its modelled wheels and mirrors. */
const NEAR = 45;
const REACH = 420;
/** Cars this close may throw a shadow into view from outside it. */
const SHADOW_REACH = 35;
const RADIUS = 2.6;

interface FleetUniforms {
  /** 0 by day, 1 at night. */
  uNight: { value: number };
}

/** Dresses a palette-textured car without changing its windows, trim or wheels. */
function dressPaletteBody(source: MeshStandardMaterial, uniforms: FleetUniforms) {
  const material = source.clone();
  material.emissive.setRGB(1, 1, 1);
  material.onBeforeCompile = (shader: Shader) => {
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec4 aSignal;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.HURT_VERTEX.common}`,
      )
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
vSignal = vec3( aSignal.x, position.x < 0.0 ? aSignal.y : aSignal.z, position.z );
vSpot = position;
${Engine.HURT_VERTEX.begin}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uNight;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}`,
      )
      .replace(
        "#include <color_fragment>",
        `// Every face samples one of the eight swatches baked by traffic-real.py.
float swatch = floor( vMapUv.x * 8.0 );
float paint = float( swatch == 1.0 );
diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, paint );
if ( vHurt.z > 0.01 ) {
  float glass = float( swatch == 2.0 );
  vec2 crack = cracked( min( vHurt.z, 0.6 ) );
  float hole = glass * step( 0.99, vHurt.z ) * step( 0.07, crack.y );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.22, 0.22 ), glass * crack.x * smoothstep( 0.05, 0.4, vHurt.z ) * ( 1.0 - hole ) );
}
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.125, 0.12 ), bareMetal() * paint );`,
      )
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = creased( normal );")
      .replace(
        "#include <emissivemap_fragment>",
        `
totalEmissiveRadiance = vec3( 1.0, 0.9, 0.76 ) * float( swatch == 5.0 ) * uNight * 4.5
  + vec3( 1.0, 0.03, 0.01 ) * float( swatch == 3.0 ) * ( uNight * 0.7 + vSignal.x * 2.4 )
  + vec3( 1.0, 0.34, 0.02 ) * float( swatch == 4.0 ) * vSignal.y * 3.0;
totalEmissiveRadiance *= 1.0 - vHurt.z;`,
      );
  };
  material.customProgramCacheKey = () => "car-fleet-palette";
  return material;
}

/** Paints only the painted texels, lights the lamps by instance and picks one of the twelve number plates. */
function dressBody(source: MeshStandardMaterial, plate: number[] | undefined, uniforms: FleetUniforms) {
  if (!plate) return dressPaletteBody(source, uniforms);
  const material = source.clone();
  // Lamp masks are data; the loader marks every emissive map as colour.
  if (material.emissiveMap) material.emissiveMap.colorSpace = NoColorSpace;
  for (const map of [material.map, material.normalMap, material.roughnessMap, material.emissiveMap])
    if (map) map.anisotropy = 8;
  material.emissive.setRGB(1, 1, 1);
  const uPlate = { value: plate };
  material.onBeforeCompile = (shader: Shader) => {
    shader.uniforms.uPlate = uPlate;
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
uniform vec4 uPlate;
attribute vec4 aSignal;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.HURT_VERTEX.common}`,
      )
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
if ( uv.x > uPlate.x - 0.0002 && 1.0 - uv.y > uPlate.y - 0.0002 ) {
  vMapUv.x += uPlate.z * mod( aSignal.w, 2.0 );
  vMapUv.y -= uPlate.w * floor( aSignal.w * 0.5 );
}
// Brake, the indicator on this side of the car, and which end this is.
vSignal = vec3( aSignal.x, position.x < 0.0 ? aSignal.y : aSignal.z, position.z );
vSpot = position;
${Engine.HURT_VERTEX.begin}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uNight;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}`,
      )
      .replace(
        "#include <color_fragment>",
        `vec4 kind = texture2D( roughnessMap, vRoughnessMapUv );
// Black trim shares its mask with the paint, whose texels are all but white.
float bare = bareMetal() * smoothstep( 0.3, 0.6, diffuseColor.r );
diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, kind.r );
float hole = 0.0;
if ( vHurt.z > 0.01 ) {
  // Only the panes are this smooth, dark and not of a lamp.
  float pane = step( 0.5, kind.r ) * ( 1.0 - smoothstep( 0.054, 0.066, kind.g ) );
  vec2 crack = cracked( min( vHurt.z, 0.6 ) );
  // A few splinters stay in the frame.
  hole = pane * step( 0.99, vHurt.z ) * step( 0.07, crack.y );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.22, 0.22 ), pane * crack.x * smoothstep( 0.05, 0.4, vHurt.z ) * ( 1.0 - hole ) );
  diffuseColor.rgb *= 1.0 - 0.75 * max( hole, ( 1.0 - pane ) * ( 1.0 - kind.r ) * vHurt.z );
}
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.125, 0.12 ), bare * ( 1.0 - hole ) );`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "float roughnessFactor = mix( mix( kind.g, 0.55, bare ), 1.0, hole );",
      )
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = creased( normal );")
      .replace(
        "#include <emissivemap_fragment>",
        `// The masks are lossy and bleed into each other, hence the thresholds and the split by end.
vec3 lamp = texture2D( emissiveMap, vEmissiveMapUv ).rgb;
float front = step( vSignal.z, 0.0 );
totalEmissiveRadiance = vec3( 1.0, 0.9, 0.76 ) * smoothstep( 0.45, 0.9, lamp.r ) * front * uNight * 4.5
  + vec3( 1.0, 0.03, 0.01 ) * ( 1.0 - front ) * ( smoothstep( 0.25, 0.45, lamp.g ) * uNight * 0.7 + smoothstep( 0.65, 0.92, lamp.g ) * vSignal.x * 2.4 )
  + vec3( 1.0, 0.34, 0.02 ) * smoothstep( 0.45, 0.85, lamp.b ) * vSignal.y * 3.0;
totalEmissiveRadiance *= 1.0 - vHurt.z;`,
      );
  };
  material.customProgramCacheKey = () => "car-fleet";
  return material;
}

/** What one car adds to the instance buffers. A damaged one is drawn by its wreck, all but the wheels. */
interface Entry extends Engine.Wreckable {
  seed: number;
  /** FL, FR, RL, RR. */
  wheels: [Matrix4, Matrix4, Matrix4, Matrix4];
  wheelsDirty: boolean;
  poseId: number;
  spin: number;
  steer: number;
}

/** The same seed always gives the same car. */
function createEntry(seed: number, parked: boolean): Entry {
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

/** Sends only the instances in use to the graphics card. */
function upload(attribute: InstancedBufferAttribute, count: number) {
  // A shorter visible prefix must not discard writes still waiting for the renderer.
  const pending = attribute.updateRanges[0];
  const size = count * attribute.itemSize;
  if (pending) pending.count = Math.max(pending.count, size);
  else attribute.addUpdateRange(0, size);
  attribute.needsUpdate = true;
}

function lightMesh(scene: Object3D, name: string) {
  const node = scene.getObjectByName(name);
  if (!(node instanceof Mesh)) throw new Error(`${LIGHT_URL} has no mesh ${name}`);
  return node as Mesh<BufferGeometry, MeshStandardMaterial>;
}

/** Of a light model, front and rear. */
function axlesOf(scene: Object3D, name: string): [number, number] {
  const [front, rear] = lightMesh(scene, name).userData.axles as [number, number];
  // Blender's forward is +y, ours is -z.
  return [-front, -rear];
}

/** Parked cars keep their paint and lights. A new pose or a different occupant invalidates a slot. */
class ParkedSlots {
  private readonly poses: number[] = [];
  dirty = false;

  changed(index: number, poseId: number) {
    if (this.poses[index] === poseId) return false;
    this.poses[index] = poseId;
    this.dirty = true;
    return true;
  }
}

/** Draws many light cars with one instanced mesh per silhouette and distance, plus one for all near wheels. The room is
 * per silhouette, near and far; cars that no longer fit are left out. */
class Fleet {
  readonly root = new Group();
  private readonly bodies: InstancedMesh[] = [];
  private readonly signals: InstancedBufferAttribute[] = [];
  private readonly wheel: InstancedMesh;
  /** By silhouette. */
  readonly materials: MeshStandardMaterial[] = [];
  readonly eye = new Vector3();
  private readonly geometries: BufferGeometry[] = [];
  /** The damaged cars drawn in this frame. */
  private readonly shown: Engine.Wreck[] = [];
  private readonly axles: [front: number, rear: number][];
  private readonly uniforms: FleetUniforms = { uNight: { value: 0 } };
  private readonly frustum = new Frustum();
  private readonly view = new Matrix4();
  private readonly sphere = new Sphere(new Vector3(), RADIUS);
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly quaternion = new Quaternion();
  private readonly offset = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly local = new Matrix4();

  private nextPose = 0;
  private readonly parkedBodies?: ParkedSlots[];
  private readonly parkedWheels?: ParkedSlots;

  constructor({ scene }: GLTF, room: readonly [near: number, far: number], kind: "parked" | "traffic") {
    this.axles = SILHOUETTES.map((name) => axlesOf(scene, name));
    for (const name of SILHOUETTES) {
      const near = lightMesh(scene, name);
      const material = dressBody(near.material, near.userData.plate as number[] | undefined, this.uniforms);
      this.materials.push(material);
      for (const [i, source] of [near, lightMesh(scene, `${name}_far`)].entries()) {
        const capacity = room[i]!;
        // Two fleets share the model, but each owns the attribute it writes.
        const geometry = source.geometry.clone();
        const signal = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
        geometry.setAttribute("aSignal", signal);
        const mesh = this.add(new InstancedMesh(geometry, material, capacity));
        mesh.setColorAt(0, new Color());
        mesh.instanceColor!.setUsage(DynamicDrawUsage);
        this.geometries.push(geometry);
        this.bodies.push(mesh);
        this.signals.push(signal);
      }
    }
    if (kind === "parked") {
      this.parkedBodies = this.bodies.map(() => new ParkedSlots());
      this.parkedWheels = new ParkedSlots();
    }
    const { geometry, material } = lightMesh(scene, "wheel");
    this.wheel = this.add(
      new InstancedMesh(geometry, material, (room[0] * SILHOUETTES.length + Engine.MAX_WRECKS) * 4),
    );
  }

  private add(mesh: InstancedMesh) {
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.count = 0;
    // Culling is done car by car in draw().
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    this.root.add(mesh);
    return mesh;
  }

  /** Poses the body; wheels are only needed when the car is drawn nearby. */
  place(
    entry: Entry,
    x: number,
    y: number,
    z: number,
    heading: number,
    pitch: number,
    roll: number,
    spin: number,
    steer: number,
  ) {
    const { euler, quaternion, offset, one } = this;
    entry.matrix.compose(offset.set(x, y, z), quaternion.setFromEuler(euler.set(pitch, heading, roll)), one);
    entry.spin = spin;
    entry.steer = steer;
    entry.wheelsDirty = true;
    if (entry.parked) entry.poseId = ++this.nextPose;
  }

  private placeWheels(entry: Entry) {
    const { euler, quaternion, offset, one, local } = this;
    const axle = this.axles[entry.silhouette]!;
    for (let i = 0; i < 4; i++) {
      const left = i % 2 === 0;
      // A left wheel is a right one turned half way round, so it rolls the other way about its own axis.
      euler.set(left ? entry.spin : -entry.spin, (left ? Math.PI : 0) + (i < 2 ? entry.steer : 0), 0);
      offset.set((left ? -0.5 : 0.5) * CAR.track, CAR.wheelRadius, axle[i < 2 ? 0 : 1]);
      entry.wheels[i]!.multiplyMatrices(entry.matrix, local.compose(offset, quaternion.setFromEuler(euler), one));
    }
    entry.wheelsDirty = false;
  }

  begin(camera: Camera, night: number) {
    camera.updateMatrixWorld();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.frustum.setFromProjectionMatrix(
      this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    this.uniforms.uNight.value = night;
    for (const mesh of this.bodies) mesh.count = 0;
    this.wheel.count = 0;
    for (const { mesh } of this.shown) mesh.visible = false;
    this.shown.length = 0;
  }

  draw(entry: Entry) {
    const { sphere, wheel } = this;
    sphere.center.setFromMatrixPosition(entry.matrix);
    sphere.center.y += 0.8;
    const distance = sphere.center.distanceTo(this.eye);
    if (distance > REACH || (distance > SHADOW_REACH && !this.frustum.intersectsSphere(sphere))) return;
    const near = distance < NEAR || entry.wreck !== null;
    if (entry.wreck) {
      entry.wreck.show(entry);
      this.shown.push(entry.wreck);
    } else {
      const slot = entry.silhouette * 2 + (near ? 0 : 1);
      const mesh = this.bodies[slot]!;
      if (mesh.count === mesh.instanceMatrix.count) return;
      const index = mesh.count++;
      if (!this.parkedBodies || this.parkedBodies[slot]!.changed(index, entry.poseId)) {
        mesh.setMatrixAt(index, entry.matrix);
        mesh.setColorAt(index, entry.color);
        this.signals[slot]!.setXYZW(index, entry.brake, entry.left, entry.right, entry.plate);
      }
    }
    if (near) {
      if (this.parkedWheels && !this.parkedWheels.changed(wheel.count / 4, entry.poseId)) {
        wheel.count += 4;
        return;
      }
      if (entry.wheelsDirty) this.placeWheels(entry);
      for (const matrix of entry.wheels) wheel.setMatrixAt(wheel.count++, matrix);
    }
  }

  end() {
    for (let i = 0; i < this.bodies.length; i++) {
      const mesh = this.bodies[i]!;
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      const slots = this.parkedBodies?.[i];
      if (slots) {
        if (!slots.dirty) continue;
        slots.dirty = false;
      }
      upload(mesh.instanceMatrix, mesh.count);
      upload(mesh.instanceColor!, mesh.count);
      upload(this.signals[i]!, mesh.count);
    }
    this.wheel.visible = this.wheel.count > 0;
    if (this.wheel.visible && (!this.parkedWheels || this.parkedWheels.dirty)) {
      upload(this.wheel.instanceMatrix, this.wheel.count);
      if (this.parkedWheels) this.parkedWheels.dirty = false;
    }
  }

  /** The wheel and all textures belong to the loaded model, which other fleets share. */
  dispose() {
    for (const mesh of [...this.bodies, this.wheel]) mesh.dispose();
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}

/** One pool for the street, whoever the cars belong to. */
const pools = new WeakMap<GLTF, { wreckage: Engine.Wreckage; users: number }>();

function useWreckage(gltf: GLTF, fleet: Fleet): Engine.Wreckage {
  const pool = useMemo(() => {
    const known = pools.get(gltf);
    if (known) return known;
    const models = SILHOUETTES.map((name) => {
      const { geometry } = lightMesh(gltf.scene, name);
      return { geometry, blueprint: Engine.lightBlueprint(geometry, axlesOf(gltf.scene, name)) };
    });
    const made = { wreckage: new Engine.Wreckage(models, fleet.materials[0]!, groundHeight), users: 0 };
    pools.set(gltf, made);
    return made;
  }, [gltf, fleet]);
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

/** Nobody parks with the wheels dead straight. */
function placeParked(fleet: Fleet, entry: Entry, { x, y, z, heading, pitch = 0, roll = 0 }: ParkedCar) {
  fleet.place(entry, x, y, z, heading, pitch, roll, (entry.seed % 97) * 1.7, (((entry.seed * 37) % 11) - 5) * 0.045);
}

const MAX_TRAFFIC = 32;
/** Seconds of one indicator flash cycle. */
const BLINK = 0.72;

export function TrafficCars({ cars }: { cars: TrafficCar[] }) {
  const gltf = useLoader(GLTFLoader, LIGHT_URL);
  const [fleet, entries, paints, serials, hits] = useMemo(
    () =>
      [
        new Fleet(gltf, [MAX_TRAFFIC, MAX_TRAFFIC], "traffic"),
        Array.from({ length: MAX_TRAFFIC }, (_, i) => createEntry(i, false)),
        new Array<string>(MAX_TRAFFIC).fill(""),
        new Array<number>(MAX_TRAFFIC).fill(-1),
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
      entry.brake = car.braking ? 1 : 0;
      entry.left = car.hazards || car.indicator === 1 ? flash : 0;
      entry.right = car.hazards || car.indicator === -1 ? flash : 0;
      fleet.place(entry, car.x, car.y, car.z, car.heading, car.pitch, 0, car.spin, car.steer);
      fleet.draw(entry);
    }
    fleet.end();
  });
  return <primitive object={fleet.root} />;
}
