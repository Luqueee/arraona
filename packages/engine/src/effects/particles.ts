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

import { LOOKS } from "./particle-looks";
import { bitShader } from "./particles-shader";

/** Bits that lie about, and after them those of water, which come and go so fast that they would push the others out. */
const SOLID = 1400;
const DROPS = 900;
const GRAVITY = 9.81;
/** Bits lie about for this long and then shrink away, seconds. */
const LIFE = 75;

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
    if (material instanceof MeshStandardMaterial) material.onBeforeCompile = bitShader(this.time);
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
