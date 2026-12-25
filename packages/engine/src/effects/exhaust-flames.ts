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

const vertexShader = /* glsl */ `
  attribute vec4 origin; // where, and when it was born
  attribute vec4 aim; // axis times length, or velocity; and its life
  attribute vec4 trait; // kind, radius, strength, seed
  uniform float time;
  uniform vec3 eye; // in the car's frame
  varying vec3 at;
  varying vec3 from;
  flat varying vec3 side;
  flat varying vec3 above;
  flat varying vec3 along;
  flat varying vec3 start;
  flat varying vec4 look; // kind, age, strength, seed
  void main() {
    float age = (time - origin.w) / aim.w;
    look = vec4(trait.x, age, trait.z, trait.w);
    at = from = vec3(0.0);
    start = origin.xyz;
    side = above = along = vec3(0.0);
    if (age < 0.0 || age >= 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec3 p;
    float size = trait.y;
    // How much nearer than it is the depth test takes it to be.
    float bias = 0.0;
    if (trait.x < 0.5) {
      float grown = length(aim.xyz) * mix(0.6, 1.0, smoothstep(0.0, 0.25, age)) * (1.0 - 0.25 * age);
      vec3 axis = normalize(aim.xyz);
      vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), axis));
      vec3 v = cross(axis, u);
      p = start + u * position.x * 2.0 * size + v * position.y * 2.0 * size + axis * (position.z + 0.5) * grown;
      side = u / size;
      above = v / size;
      along = axis / grown;
      at = p;
      from = eye;
    } else {
      at = vec3(position.xy * 2.0, 0.0);
      if (trait.x < 1.5) {
        p = vec3(start.x + position.x * 2.0 * size, 0.025, start.z - position.y * 2.0 * size);
        // Kerbs and slopes rise above the plane the car stands on.
        bias = 0.45;
      } else if (trait.x < 2.5) {
        p = start + vec3(position.xy * 2.0 * size, 0.0);
        // It stands for light on the bodywork, so it must not show as a disc from the side.
        float facing = normalize(eye - start).z;
        look.z *= facing * facing;
      } else {
        float t = age * aim.w;
        vec3 velocity = aim.xyz + vec3(0.0, -9.8 * t, 0.0);
        vec3 middle = start + aim.xyz * t + vec3(0.0, -4.9 * t * t, 0.0);
        middle.y = max(middle.y, 0.02);
        vec3 axis = normalize(velocity);
        vec3 across = normalize(cross(axis, eye - middle));
        p = middle + across * position.x * 2.0 * size + axis * position.y * (0.02 + 0.014 * length(velocity));
      }
    }
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    if (bias > 0.0) {
      vec4 nearer = projectionMatrix * modelViewMatrix * vec4(p + bias * normalize(eye - p), 1.0);
      gl_Position.z = nearer.z / nearer.w * gl_Position.w;
    }
  }`;

const fragmentShader = /* glsl */ `
  uniform float flame;
  uniform float glow;
  varying vec3 at;
  varying vec3 from;
  flat varying vec3 side;
  flat varying vec3 above;
  flat varying vec3 along;
  flat varying vec3 start;
  flat varying vec4 look;

  float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1130, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    vec2 o = vec2(0.0, 1.0);
    return mix(
      mix(mix(hash(i), hash(i + o.yxx), f.x), mix(hash(i + o.xyx), hash(i + o.yyx), f.x), f.y),
      mix(mix(hash(i + o.xxy), hash(i + o.yxy), f.x), mix(hash(i + o.xyy), hash(i + o.yyy), f.x), f.y),
      f.z);
  }

  // The jet is a small volume, so it holds up from behind, along its axis, as well as from the side.
  vec3 jet() {
    vec3 ray = normalize(at - from);
    // In the frame of the jet: across from -1 to 1, along from 0 at the outlet to 1 at the tip.
    vec3 o = from - start;
    vec3 a = vec3(dot(o, side), dot(o, above), dot(o, along));
    vec3 d = vec3(dot(ray, side), dot(ray, above), dot(ray, along));
    d += vec3(equal(d, vec3(0.0))) * 1e-5;
    vec3 t0 = (vec3(-1.0, -1.0, 0.0) - a) / d;
    vec3 t1 = (vec3(1.0) - a) / d;
    vec3 low = min(t0, t1);
    vec3 high = max(t0, t1);
    float near = max(max(low.x, low.y), max(low.z, 0.0));
    float far = min(high.x, min(high.y, high.z));
    if (far <= near) return vec3(0.0);
    const int STEPS = 12;
    float stride = (far - near) / float(STEPS);
    float t = near + stride * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float age = look.y;
    vec3 light = vec3(0.0);
    for (int i = 0; i < STEPS; i++, t += stride) {
      vec3 p = a + d * t;
      float s = p.z;
      // Eddies run outwards and roll as the jet dies.
      vec3 q = vec3(p.xy * 1.5, s * 3.2 - age * 5.0) + look.w * vec3(17.0, 31.0, 53.0);
      float eddies = noise(q) * 0.65 + noise(q * 2.7 + 9.0) * 0.35;
      float r = length(p.xy);
      float width = mix(0.2, 0.8, smoothstep(0.0, 0.55, s)) * (1.0 - 0.7 * smoothstep(0.55, 1.0, s));
      float density = smoothstep(0.0, 0.45, width - r + (eddies - 0.55) * (0.3 + 1.3 * s));
      density *= 1.0 - smoothstep(0.4, 0.95, s + (0.5 - eddies) * 1.1 + 0.35 * age);
      density *= smoothstep(0.0, 0.07, from.y + ray.y * t);
      // Thin parts have cooled down: they are red, and the thick middle yellow.
      float heat = s + 0.3 * r + 0.3 * age + 0.5 * (0.5 - eddies);
      vec3 tint = mix(vec3(0.45, 0.8, 2.1), vec3(1.7, 0.42, 0.03), smoothstep(0.1, 0.36, heat));
      tint = mix(tint, vec3(0.75, 0.09, 0.004), smoothstep(0.45, 0.95, heat));
      light += tint * density * density * (1.0 + 2.4 * smoothstep(0.4, 0.0, s));
    }
    return light * stride * 11.0 * flame * (0.45 + 0.75 * look.z) * pow(1.0 - age, 1.3);
  }

  void main() {
    vec3 light;
    float fade = 1.0 - look.y;
    if (look.x < 0.5) light = jet();
    else if (look.x < 2.5) {
      float edge = max(0.0, 1.0 - dot(at.xy, at.xy));
      light = vec3(1.0, 0.33, 0.05) * glow * look.z * edge * edge * edge * edge * fade;
    } else {
      float edge = (1.0 - at.x * at.x) * (1.0 - at.y * at.y);
      light = mix(vec3(1.0, 0.2, 0.03), vec3(1.0, 0.7, 0.3), fade) * flame * 0.8 * edge * fade;
    }
    gl_FragColor = vec4(light, 1.0);
  }`;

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
