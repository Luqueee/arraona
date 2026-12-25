import {
  AdditiveBlending,
  BoxGeometry,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Vector3,
} from "three";
import type { Camera } from "three";
import { runtime, type CarState } from "@arraona/shared";
import type { MeshBasicNodeMaterial } from "three/webgpu";

import { exhaustNodes } from "./exhaust-nodes";
import { fragmentShader, vertexShader } from "./exhaust-shaders";

type Point = readonly [x: number, y: number, z: number];

/** Outlet of one pipe and where it points, in the car's frame. */
export interface Exhaust {
  position: Point;
  direction: Point;
}

const POOL = 160;
const KIND = { jet: 0, ground: 1, bumper: 2, spark: 3 } as const;
/** Reach of a jet, metres, of which about two thirds show, and how long it burns, seconds, from the weakest pop on. */
const LENGTH = [0.2, 1.02] as const;
const LIFE = [0.04, 0.115] as const;
/** Pops stronger than this throw sparks, up to this many per pipe. */
const SPARKS_FROM = 0.55;
const SPARKS = 7;
/** Radiance after exposure: bright enough to bloom at any hour. */
const FLAME_LIGHT = 5;
/** The light it throws shows more the darker it is. */
const GLOW_LIGHT = 0.095;
const GLOW_ADAPTATION = 0.4;

const mix = (range: readonly [number, number], t: number) => range[0] + (range[1] - range[0]) * t;
const spread = (width: number) => (Math.random() - 0.5) * width;

/**
 * Everything a backfire lights up, in one draw call: the jets, their light on the road and the bumper, and sparks.
 * It moves with the car. The light is painted, as a real lamp coming and going would recompile every shader.
 */
export class ExhaustFlames {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial | MeshBasicNodeMaterial>;
  private readonly values = { time: 0, flame: 1, glow: 1 };
  private readonly origins = new Float32Array(POOL * 4).fill(-1e6);
  private readonly aims = new Float32Array(POOL * 4).fill(1);
  private readonly traits = new Float32Array(POOL * 4);
  private readonly attributes: InstancedBufferAttribute[];
  private readonly eye = new Vector3();
  private readonly inverse = new Matrix4();
  private cursor = 0;
  /** When the last of what is alive goes out. */
  private until = 0;

  constructor() {
    const box = new BoxGeometry(1, 1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.index = box.index;
    geometry.setAttribute("position", box.getAttribute("position"));
    geometry.instanceCount = POOL;
    this.attributes = [this.origins, this.aims, this.traits].map((data) =>
      new InstancedBufferAttribute(data, 4).setUsage(DynamicDrawUsage),
    );
    geometry.setAttribute("origin", this.attributes[0]!);
    geometry.setAttribute("aim", this.attributes[1]!);
    geometry.setAttribute("trait", this.attributes[2]!);
    const material = runtime.webgpu
      ? exhaustNodes(this.eye, this.values)
      : new ShaderMaterial({
          uniforms: { time: { value: 0 }, eye: { value: this.eye }, flame: { value: 1 }, glow: { value: 1 } },
          vertexShader,
          fragmentShader,
          transparent: true,
          depthWrite: false,
          blending: AdditiveBlending,
        });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this.mesh.onBeforeRender = (_renderer, _scene, camera: Camera) => {
      this.eye
        .setFromMatrixPosition(camera.matrixWorld)
        .applyMatrix4(this.inverse.copy(this.mesh.matrixWorld).invert());
      if (material instanceof ShaderMaterial) material.uniformsNeedUpdate = true;
    };
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  clear() {
    this.mesh.visible = false;
    this.until = this.cursor = 0;
    this.origins.fill(-1e6);
    this.attributes[0]!.clearUpdateRanges();
    this.attributes[0]!.addUpdateRange(0, this.origins.length);
    this.attributes[0]!.needsUpdate = true;
  }

  /** Lights one pipe. */
  fire(time: number, strength: number, { position: [x, y, z], direction }: Exhaust) {
    // Pops of the same strength still differ in length, width and direction.
    const vigour = Math.min(1, strength * (0.8 + 0.4 * Math.random()));
    const length = mix(LENGTH, vigour);
    const life = mix(LIFE, Math.min(1, strength * (0.75 + 0.5 * Math.random())));
    const norm = Math.hypot(...direction);
    const dx = direction[0] / norm + spread(0.08);
    const dy = direction[1] / norm + spread(0.08);
    const dz = direction[2] / norm;
    const radius = length * (0.13 + 0.04 * Math.random()) + 0.03;
    this.put(time, x, y, z, dx * length, dy * length, dz * length, life, KIND.jet, radius, vigour);
    const reach = 0.7 + 1.1 * vigour;
    this.put(time, x + dx * length * 0.4, 0, z + dz * length * 0.4, 0, 0, 0, life * 1.15, KIND.ground, reach, vigour);
    this.put(time, x, y + 0.07, z + 0.015, 0, 0, 0, life * 1.15, KIND.bumper, 0.2 + 0.2 * vigour, vigour);
    if (strength < SPARKS_FROM) return;
    for (let i = Math.ceil(((SPARKS * (strength - SPARKS_FROM)) / (1 - SPARKS_FROM)) * Math.random()); i > 0; i--) {
      const speed = 3 + 5 * Math.random();
      this.put(
        time,
        x,
        y,
        z,
        (dx + spread(0.7)) * speed,
        (dy + 0.12 + spread(0.6)) * speed,
        dz * speed,
        0.12 + 0.24 * Math.random(),
        KIND.spark,
        0.0035,
        1,
      );
    }
  }

  private put(
    time: number,
    x: number,
    y: number,
    z: number,
    ax: number,
    ay: number,
    az: number,
    life: number,
    kind: number,
    size: number,
    strength: number,
  ) {
    const i = this.cursor * 4;
    this.attributes[0]!.setXYZW(this.cursor, x, y, z, time);
    this.attributes[1]!.setXYZW(this.cursor, ax, ay, az, life);
    this.attributes[2]!.setXYZW(this.cursor, kind, size, strength, Math.random());
    for (const attribute of this.attributes) {
      attribute.addUpdateRange(i, 4);
      attribute.needsUpdate = true;
    }
    this.cursor = (this.cursor + 1) % POOL;
    this.until = Math.max(this.until, time + life);
  }

  update(time: number, { position, quaternion }: CarState, exposure: number) {
    const { mesh } = this;
    mesh.visible = time < this.until;
    if (!mesh.visible) return;
    mesh.position.fromArray(position);
    mesh.quaternion.fromArray(quaternion);
    this.values.time = time;
    this.values.flame = FLAME_LIGHT / exposure;
    this.values.glow = GLOW_LIGHT / exposure ** GLOW_ADAPTATION;
    if (mesh.material instanceof ShaderMaterial) {
      mesh.material.uniforms.time!.value = this.values.time;
      mesh.material.uniforms.flame!.value = this.values.flame;
      mesh.material.uniforms.glow!.value = this.values.glow;
    }
  }
}
