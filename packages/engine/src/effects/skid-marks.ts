import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, ShaderMaterial } from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { attribute, float, smoothstep, uniform, vec3 } from "three/tsl";
import type { Wheel } from "@arraona/physics";
import { runtime } from "@arraona/shared";

const SEGMENTS = 1600;
const LIFETIME = 50;
/** Share of the tyre's width that touches the road, halved. */
const TREAD = 0.46;
const LIFT = 0.012;
/** Scrub below this leaves nothing on the road. */
const THRESHOLD = 0.14;
/** Shortest and longest piece, metres. A longer gap is a reset, not a skid. */
const MIN_PIECE = 0.1;
const MAX_PIECE = 4;

/** End of the last piece laid by one wheel. */
interface Trail {
  laying: boolean;
  x: number;
  y: number;
  z: number;
  left: [number, number, number];
  right: [number, number, number];
  strength: number;
}

/** All tyre marks in one mesh: a ring buffer of quads that fade on the GPU and are overwritten oldest first. */
export class SkidMarks {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial | MeshBasicNodeMaterial>;
  private readonly time = { value: 0 };
  private readonly positions = new Float32Array(SEGMENTS * 12);
  /** Birth time, strength and position across the tread (-1, 1), per vertex. */
  private readonly marks = new Float32Array(SEGMENTS * 12);
  private readonly positionAttribute: BufferAttribute;
  private readonly markAttribute: BufferAttribute;
  private readonly trails: Trail[];
  private cursor = 0;
  private visibleUntil = -Infinity;

  constructor() {
    const geometry = new BufferGeometry();
    this.positionAttribute = new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage);
    this.markAttribute = new BufferAttribute(this.marks, 3).setUsage(DynamicDrawUsage);
    geometry.setAttribute("position", this.positionAttribute);
    geometry.setAttribute("mark", this.markAttribute);
    const indices = new Uint16Array(SEGMENTS * 6);
    for (let i = 0; i < SEGMENTS; i++)
      indices.set([4 * i, 4 * i + 1, 4 * i + 2, 4 * i + 2, 4 * i + 1, 4 * i + 3], 6 * i);
    geometry.setIndex(new BufferAttribute(indices, 1));
    this.marks.fill(-1e6);

    const material = runtime.webgpu ? this.nodeMaterial() : this.shaderMaterial();
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1;
    this.trails = Array.from({ length: 4 }, () => ({
      laying: false,
      x: 0,
      y: 0,
      z: 0,
      left: [0, 0, 0],
      right: [0, 0, 0],
      strength: 0,
    }));
  }

  private shaderMaterial() {
    return new ShaderMaterial({
      uniforms: { time: this.time },
      vertexShader: /* glsl */ `
        attribute vec3 mark;
        uniform float time;
        varying float strength;
        varying float across;
        void main() {
          float age = (time - mark.x) / ${LIFETIME.toFixed(1)};
          strength = mark.y * (1.0 - smoothstep(0.55, 1.0, age));
          across = mark.z;
          gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying float strength;
        varying float across;
        void main() {
          // Two darker shoulders, as the edges of the tread carry the load.
          float edge = 1.0 - smoothstep(0.82, 1.0, abs(across));
          float shoulders = 0.72 + 0.28 * smoothstep(0.25, 0.7, abs(across));
          gl_FragColor = vec4(vec3(0.004), strength * edge * shoulders);
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
  }

  private nodeMaterial() {
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const mark = attribute("mark", "vec3");
    const time = uniform(0).onRenderUpdate(() => this.time.value);
    const age = time.sub(mark.x).div(LIFETIME);
    const across = mark.z.abs();
    const edge = float(1).sub(smoothstep(0.82, 1, across));
    const shoulders = smoothstep(0.25, 0.7, across).mul(0.28).add(0.72);
    material.colorNode = vec3(0.004);
    material.opacityNode = mark.y
      .mul(float(1).sub(smoothstep(0.55, 1, age)))
      .mul(edge)
      .mul(shoulders);
    return material;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  update(time: number, wheels: readonly Wheel[]) {
    this.time.value = time;
    if (time > this.visibleUntil) this.mesh.visible = false;
    for (let i = 0; i < wheels.length; i++) this.lay(time, this.trails[i]!, wheels[i]!);
  }

  private lay(time: number, trail: Trail, wheel: Wheel) {
    const dark = wheel.surface.loose ? 0.3 : 0.62;
    const strength = wheel.contact ? Math.min(1, Math.max(0, wheel.scrub - THRESHOLD) * 1.9) * dark : 0;
    if (strength === 0 && !trail.laying) return;
    this.layActive(time, trail, wheel, strength);
  }

  private layActive(time: number, trail: Trail, wheel: Wheel, strength: number) {
    const { patch } = wheel;
    const halfWidth = wheel.width * TREAD;
    const dx = patch.x - trail.x;
    const dy = patch.y - trail.y;
    const dz = patch.z - trail.z;
    const length = Math.hypot(dx, dz);
    if (!trail.laying || length > MAX_PIECE) {
      trail.laying = strength > 0;
      trail.strength = 0;
      trail.x = patch.x;
      trail.y = patch.y;
      trail.z = patch.z;
      // The first piece opens to full width as soon as the direction is known.
      trail.left[0] = trail.right[0] = Number.NaN;
      return;
    }
    if (length < MIN_PIECE) return;

    const sx = (-dz / length) * halfWidth;
    const sz = (dx / length) * halfWidth;
    if (Number.isNaN(trail.left[0])) {
      setPoint(trail.left, trail.x - sx, trail.y + LIFT, trail.z - sz);
      setPoint(trail.right, trail.x + sx, trail.y + LIFT, trail.z + sz);
    }
    const base = this.cursor * 12;
    this.positions.set(trail.left, base);
    this.positions.set(trail.right, base + 3);
    setPoint(trail.left, patch.x - sx, patch.y + LIFT, patch.z - sz);
    setPoint(trail.right, patch.x + sx, patch.y + LIFT, patch.z + sz);
    this.positions.set(trail.left, base + 6);
    this.positions.set(trail.right, base + 9);
    this.writeMarks(base, time, trail.strength, strength);
    this.positionAttribute.addUpdateRange(base, 12);
    this.markAttribute.addUpdateRange(base, 12);
    this.positionAttribute.needsUpdate = this.markAttribute.needsUpdate = true;
    this.cursor = (this.cursor + 1) % SEGMENTS;
    // Leave a margin for the float32 mark and shader time rounding.
    this.visibleUntil = time + LIFETIME + 0.1;
    this.mesh.visible = true;
    trail.x += dx;
    trail.y += dy;
    trail.z += dz;
    trail.strength = strength;
    trail.laying = strength > 0;
  }

  private writeMarks(base: number, time: number, previous: number, strength: number) {
    for (let v = 0; v < 4; v++) {
      this.marks[base + 3 * v] = time;
      this.marks[base + 3 * v + 1] = v < 2 ? previous : strength;
      this.marks[base + 3 * v + 2] = v % 2 === 0 ? -1 : 1;
    }
  }
}

function setPoint(point: [number, number, number], x: number, y: number, z: number) {
  point[0] = x;
  point[1] = y;
  point[2] = z;
}
