import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
} from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import {
  attribute,
  float,
  mix,
  normalLocal,
  positionLocal,
  smoothstep,
  transformNormalToView,
  uniform,
  vec3,
} from "three/tsl";
import { runtime } from "@arraona/shared";
import type { GroundHeight } from "@arraona/physics";
import type { Bit } from "@arraona/simulation";

/** Bits that lie about, and after them those of water, which come and go so fast that they would push the others out. */
const SOLID = 1400;
const DROPS = 900;
const GRAVITY = 9.81;
/** Bits lie about for this long and then shrink away, seconds. */
const LIFE = 75;

interface Look {
  /** Half sizes in metres of an average one. */
  size: readonly [x: number, y: number, z: number];
  /** Linear colours to choose from. */
  colours: readonly (readonly [number, number, number])[];
  roughness: number;
  /** Random speed in every direction, m/s, and where around the place they start, metres. */
  burst: number;
  spread: number;
  /** Sails down at this speed instead of falling, m/s. */
  sails?: number;
}

const LOOKS: Record<Bit, Look> = {
  glass: {
    size: [0.019, 0.006, 0.015],
    colours: [
      [0.62, 0.8, 0.76],
      [0.85, 0.95, 0.93],
      [0.42, 0.62, 0.57],
    ],
    roughness: 0.22,
    burst: 1.7,
    spread: 0.3,
  },
  splinter: {
    size: [0.012, 0.009, 0.1],
    colours: [
      [0.42, 0.26, 0.13],
      [0.55, 0.38, 0.21],
      [0.25, 0.14, 0.07],
    ],
    roughness: 0.85,
    burst: 2.2,
    spread: 0.2,
  },
  leaf: {
    size: [0.045, 0.003, 0.055],
    colours: [
      [0.07, 0.13, 0.025],
      [0.12, 0.17, 0.03],
      [0.2, 0.17, 0.04],
    ],
    roughness: 0.7,
    burst: 1.1,
    spread: 1.3,
    sails: 1.1,
  },
  bark: {
    size: [0.03, 0.008, 0.055],
    colours: [
      [0.16, 0.12, 0.08],
      [0.27, 0.23, 0.16],
      [0.09, 0.06, 0.04],
    ],
    roughness: 0.95,
    burst: 1.5,
    spread: 0.15,
  },
  soil: {
    size: [0.036, 0.024, 0.032],
    colours: [
      [0.045, 0.028, 0.017],
      [0.07, 0.045, 0.027],
      [0.03, 0.02, 0.013],
    ],
    roughness: 1,
    burst: 1.7,
    spread: 0.3,
  },
  stone: {
    size: [0.031, 0.02, 0.026],
    colours: [
      [0.38, 0.36, 0.33],
      [0.26, 0.25, 0.23],
      [0.46, 0.44, 0.4],
    ],
    roughness: 0.95,
    burst: 1.9,
    spread: 0.15,
  },
  litter: {
    size: [0.055, 0.007, 0.042],
    colours: [
      [0.72, 0.7, 0.66],
      [0.5, 0.06, 0.05],
      [0.05, 0.16, 0.4],
      [0.35, 0.24, 0.12],
      [0.8, 0.62, 0.1],
    ],
    roughness: 0.7,
    burst: 2,
    spread: 0.2,
  },
  metal: {
    size: [0.024, 0.01, 0.036],
    colours: [
      [0.2, 0.2, 0.21],
      [0.42, 0.42, 0.43],
      [0.07, 0.08, 0.08],
    ],
    roughness: 0.35,
    burst: 2.4,
    spread: 0.1,
  },
  water: {
    size: [0.02, 0.055, 0.02],
    colours: [
      [0.7, 0.77, 0.8],
      [0.88, 0.92, 0.94],
    ],
    roughness: 0.15,
    burst: 0.75,
    spread: 0.06,
  },
};

/** Everything small that flies about. A bit is written once, when it is born; its flight and rest happen on the GPU. */
class Bits {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshStandardMaterial | MeshStandardNodeMaterial>;
  private readonly time = { value: 0 };
  /** Origin and birth time; velocity and time in the air; colour and roughness; size and life, negative if it sails. */
  private readonly births = new Float32Array((SOLID + DROPS) * 4).fill(-1e6);
  private readonly motions = new Float32Array((SOLID + DROPS) * 4).fill(1);
  private readonly looks = new Float32Array((SOLID + DROPS) * 4);
  private readonly forms = new Float32Array((SOLID + DROPS) * 4).fill(0.01);
  private readonly attributes: InstancedBufferAttribute[];
  private solid = 0;
  private drop = 0;
  /** When the last one is gone. */
  private end = 0;

  constructor() {
    const shard = new OctahedronGeometry(1);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute("position", shard.getAttribute("position"));
    geometry.setAttribute("normal", shard.getAttribute("normal"));
    geometry.instanceCount = SOLID + DROPS;
    this.attributes = [this.births, this.motions, this.looks, this.forms].map((data) =>
      new InstancedBufferAttribute(data, 4).setUsage(DynamicDrawUsage),
    );
    ["birth", "motion", "look", "form"].forEach((name, i) => geometry.setAttribute(name, this.attributes[i]!));

    const material = runtime.webgpu ? this.nodeMaterial() : new MeshStandardMaterial();
    if (material instanceof MeshStandardMaterial)
      material.onBeforeCompile = (shader) => {
        shader.uniforms.bitTime = this.time;
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            /* glsl */ `#include <common>
          attribute vec4 birth;
          attribute vec4 motion;
          attribute vec4 look;
          attribute vec4 form;
          uniform float bitTime;
          varying vec4 bitLook;
          vec3 bitTurned(vec3 v, vec3 axis, float angle) {
            return mix(axis * dot(axis, v), v, cos(angle)) + cross(axis, v) * sin(angle);
          }
          vec3 bitPosed(vec3 v, float seed, float left) {
            // Lies flat once it has landed.
            float yaw = seed * 6.283;
            vec3 axis = normalize(vec3(cos(yaw * 5.0), 0.3, sin(yaw * 5.0)));
            return bitTurned(bitTurned(v, vec3(0.0, 1.0, 0.0), yaw), axis, left * (6.0 + 9.0 * seed));
          }`,
          )
          .replace(
            "#include <beginnormal_vertex>",
            /* glsl */ `
          float bitSeed = fract(birth.w * 7.31 + birth.x * 3.17 + motion.x * 5.3 + motion.z * 2.9);
          float bitAge = bitTime - birth.w;
          float bitFlight = clamp(bitAge, 0.0, motion.w);
          float bitLife = abs(form.w);
          vec3 objectNormal = bitPosed(normalize(normal / form.xyz), bitSeed, motion.w - bitFlight);`,
          )
          .replace(
            "#include <begin_vertex>",
            /* glsl */ `
          float bitShrink = 1.0 - smoothstep(bitLife - 1.5, bitLife, bitAge);
          vec3 transformed = bitPosed(position * form.xyz * bitShrink, bitSeed, motion.w - bitFlight) + birth.xyz;
          if (form.w < 0.0) {
            transformed += vec3(motion.x, 0.0, motion.z) * (1.0 - exp(-2.0 * bitFlight)) * 0.5;
            transformed.y += motion.y * bitFlight;
            float sway = min(1.0, (motion.w - bitFlight) * 1.5) * min(1.0, bitFlight);
            transformed.xz += sway * 0.22 * vec2(sin(bitFlight * 3.1 + bitSeed * 40.0), cos(bitFlight * 2.6 + bitSeed * 60.0));
          } else {
            transformed += motion.xyz * bitFlight;
            transformed.y -= ${(GRAVITY / 2).toFixed(3)} * bitFlight * bitFlight;
            // Skids a little.
            transformed.xz += motion.xz * 0.09 * (1.0 - exp(-7.0 * max(0.0, bitAge - motion.w)));
          }
          bitLook = look;`,
          )
          .replace(
            "#include <project_vertex>",
            /* glsl */ `#include <project_vertex>
          if (bitAge < 0.0 || bitAge >= bitLife) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
          );
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec4 bitLook;")
          .replace("#include <color_fragment>", "diffuseColor.rgb = bitLook.rgb;")
          .replace("#include <roughnessmap_fragment>", "float roughnessFactor = bitLook.a;");
      };
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  private nodeMaterial() {
    const material = new MeshStandardNodeMaterial();
    const birth = attribute("birth", "vec4");
    const motion = attribute("motion", "vec4");
    const look = attribute("look", "vec4");
    const form = attribute("form", "vec4");
    const time = uniform(0).onRenderUpdate(() => this.time.value);
    const seed = birth.w.mul(7.31).add(birth.x.mul(3.17)).add(motion.x.mul(5.3)).add(motion.z.mul(2.9)).fract();
    const age = time.sub(birth.w);
    const flight = age.clamp(0, motion.w);
    const life = form.w.abs();
    const shrink = float(1)
      .sub(smoothstep(life.sub(1.5), life, age))
      .mul(age.greaterThanEqual(0).and(age.lessThan(life)).select(1, 0));
    const yaw = seed.mul(6.283);
    const axis = vec3(yaw.mul(5).cos(), 0.3, yaw.mul(5).sin()).normalize();
    const initial = positionLocal.mul(form.xyz).mul(shrink);
    const up = vec3(0, 1, 0);
    const yawed = mix(up.mul(up.dot(initial)), initial, yaw.cos()).add(up.cross(initial).mul(yaw.sin()));
    const angle = motion.w.sub(flight).mul(seed.mul(9).add(6));
    const posed = mix(axis.mul(axis.dot(yawed)), yawed, angle.cos()).add(axis.cross(yawed).mul(angle.sin()));
    const normal = normalLocal.div(form.xyz).normalize();
    const yawedNormal = mix(up.mul(up.dot(normal)), normal, yaw.cos()).add(up.cross(normal).mul(yaw.sin()));
    const posedNormal = mix(axis.mul(axis.dot(yawedNormal)), yawedNormal, angle.cos()).add(
      axis.cross(yawedNormal).mul(angle.sin()),
    );
    material.normalNode = transformNormalToView(posedNormal);
    const sway = motion.w.sub(flight).mul(1.5).min(1).mul(flight.min(1)).mul(0.22);
    const flying = vec3(
      motion.x
        .mul(float(1).sub(flight.mul(-2).exp()))
        .mul(0.5)
        .add(sway.mul(flight.mul(3.1).add(seed.mul(40)).sin())),
      motion.y.mul(flight),
      motion.z
        .mul(float(1).sub(flight.mul(-2).exp()))
        .mul(0.5)
        .add(sway.mul(flight.mul(2.6).add(seed.mul(60)).cos())),
    );
    const skid = age.sub(motion.w).max(0).mul(-7).exp().oneMinus().mul(0.09);
    const falling = motion.xyz
      .mul(flight)
      .add(vec3(motion.x.mul(skid), flight.mul(flight).mul(-GRAVITY / 2), motion.z.mul(skid)));
    material.positionNode = posed.add(birth.xyz).add(form.w.lessThan(0).select(flying, falling));
    material.colorNode = look.rgb;
    material.roughnessNode = look.a;
    return material;
  }

  /** Seconds of play, which stand still while the game is paused. */
  advance(dt: number) {
    this.time.value += dt;
    this.mesh.visible = this.time.value < this.end;
  }

  emit(
    bit: Bit,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    count: number,
    heightAt: GroundHeight,
  ) {
    const { size, colours, roughness, burst, spread, sails } = LOOKS[bit];
    const wet = bit === "water";
    const { births, motions, looks, forms } = this;
    const birth = this.time.value;
    for (let k = 0; k < count; k++) {
      const n = wet ? SOLID + this.drop : this.solid;
      if (wet) this.drop = (this.drop + 1) % DROPS;
      else this.solid = (this.solid + 1) % SOLID;
      const i = n * 4;
      const px = x + jitter(spread);
      const py = y + jitter(spread) * (sails ? 0.7 : 0.6);
      const pz = z + jitter(spread);
      // Not a cloud that moves as one: some hardly get going, others fly far.
      const share = 0.25 + 1.1 * Math.random();
      const mx = vx * share + jitter(burst);
      const mz = vz * share + jitter(burst);
      const my = sails ? -sails * (0.7 + 0.6 * Math.random()) : vy * share + jitter(burst);
      const scale = 0.55 + 0.9 * Math.random();
      const high = size[1] * scale;
      const floor = heightAt(px + mx * 0.5, pz + mz * 0.5, py) + high + 0.004;
      const fall = Math.max(0.02, py - floor);
      const flight = sails ? fall / -my : (my + Math.sqrt(my * my + 2 * GRAVITY * fall)) / GRAVITY;
      const life = wet ? flight : LIFE * (0.8 + 0.4 * Math.random());
      births[i] = px;
      births[i + 1] = py;
      births[i + 2] = pz;
      births[i + 3] = birth;
      motions[i] = mx;
      motions[i + 1] = my;
      motions[i + 2] = mz;
      motions[i + 3] = flight;
      const colour = colours[Math.floor(Math.random() * colours.length)]!;
      const tone = 0.75 + 0.5 * Math.random();
      looks[i] = colour[0] * tone;
      looks[i + 1] = colour[1] * tone;
      looks[i + 2] = colour[2] * tone;
      looks[i + 3] = roughness;
      forms[i] = size[0] * scale;
      forms[i + 1] = high;
      forms[i + 2] = size[2] * scale * (0.7 + 0.6 * Math.random());
      forms[i + 3] = sails ? -life : life;
      this.end = Math.max(this.end, birth + life);
      for (const attribute of this.attributes) attribute.addUpdateRange(i, 4);
    }
    for (const attribute of this.attributes) attribute.needsUpdate = true;
  }

  clear() {
    this.births.fill(-1e6);
    for (const attribute of this.attributes) {
      attribute.clearUpdateRanges();
      attribute.needsUpdate = true;
    }
    this.end = 0;
    this.mesh.visible = false;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const jitter = (by: number) => (Math.random() * 2 - 1) * by;

let current: Bits | null = null;
let ground: GroundHeight = () => 0;

/** Makes the bits. Add the mesh to the scene; `dispose` takes them away. */
export function createBits(groundHeight: GroundHeight): Bits {
  ground = groundHeight;
  current = new Bits();
  return current;
}

export function disposeBits(bits: Bits) {
  bits.dispose();
  if (current === bits) current = null;
}

/** Throws `count` bits from a place in map coordinates, all with about the same velocity, m/s. */
export function emit(bit: Bit, x: number, y: number, z: number, vx: number, vy: number, vz: number, count: number) {
  current?.emit(bit, x, y, z, vx, vy, vz, count, ground);
}

/** Time goes by for the bits. */
export function advanceBits(dt: number) {
  current?.advance(dt);
}

/** Sweeps the street. */
export function clearBits() {
  current?.clear();
}
