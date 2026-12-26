import {
  DynamicDrawUsage,
  Frustum,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Sphere,
  Vector3,
  BufferGeometry,
  type Camera,
  type Group,
  type Material,
} from "three";
import { StorageInstancedBufferAttribute } from "three/webgpu";
import { CHUNK_SIZE, type Instances } from "~/shared/world";

import { flush, mark, type InstanceUploads } from "./instance-uploads";
import { clearance, setTreeData, treeAttribute } from "./tree-instances";

const STATE = 3;
const TINT = 3;
/** Share of a level's reach over which it dissolves into the next one. */
const BAND = 0.1;

export interface Level {
  geometry: BufferGeometry;
  /** Distances in metres where this level is complete and where it has fully dissolved. */
  from: number;
  until: number;
}

interface LayerMaterials {
  lit: Material;
  depth: Material | null;
}

interface Batch extends InstanceUploads {
  level: Level;
  materials: LayerMaterials;
  matrices: Float32Array;
  state: Float32Array;
  tints: Float32Array;
  treeData: Float32Array | null;
  treeGeometry: boolean;
  slots: Uint32Array;
  capacity: number;
  shadow: boolean;
}

interface Species {
  pending: "clean" | "visibility" | "instances";
  sources: Set<Instances>;
  batches: Batch[];
  reach: number;
  shadowReach: number;
  /** Keeps its detail for longer when seen from the air. */
  tree: boolean;
}

/**
 * Draws many copies of a few models. Every frame each copy goes to the batch of its level of detail, if its chunk and
 * its own sphere are in view. One InstancedMesh per model and level serves every loaded cell: splitting by cell or
 * chunk as well would multiply draw calls.
 *
 * Shadows have their own batches with cheaper models, because trees behind the camera still darken what is in front.
 */
export class PropField {
  private readonly species = new Map<string, Species>();
  private readonly frustum = new Frustum();
  private readonly projection = new Matrix4();
  private readonly previous = new Matrix4();
  private readonly sphere = new Sphere();
  private readonly eye = new Vector3();
  private scale = 0;
  private lift = 1;
  private readonly pending = new Set<Species>();

  constructor(private readonly group: Group) {}

  /** Says how the copies called `name` look. */
  define(name: string, levels: Level[], materials: LayerMaterials, shadows: Level[], tree = false): void {
    const batches = [
      ...levels.map((level) => this.batch(level, materials, false, name.startsWith("tree:"))),
      ...shadows.map((level) => this.batch(level, materials, true, name.startsWith("tree:"))),
    ];
    this.species.set(name, {
      pending: "clean",
      sources: new Set(),
      batches,
      tree,
      reach: Math.max(...batches.map((b) => b.level.until)),
      shadowReach: Math.max(0, ...shadows.map((level) => level.until)),
    });
  }

  add(name: string, source: Instances): void {
    this.species.get(name)!.sources.add(source);
    this.invalidate(name, "instances");
  }

  remove(name: string, source: Instances): void {
    this.species.get(name)!.sources.delete(source);
    this.invalidate(name, "instances");
  }

  private batch(level: Level, materials: LayerMaterials, shadow: boolean, treeGeometry: boolean): Batch {
    const batch = { level, materials, shadow, treeGeometry, count: 0, dirty: new Array<number>(8) } as Batch;
    this.grow(batch, 16);
    return batch;
  }

  private grow(batch: Batch, capacity: number): void {
    const { level, materials, shadow } = batch;
    // Shares the model's vertex buffers with every other batch that draws it.
    const geometry = new BufferGeometry();
    for (const [name, attribute] of Object.entries(level.geometry.attributes)) geometry.setAttribute(name, attribute);
    geometry.setIndex(level.geometry.index);
    const state = new InstancedBufferAttribute(new Float32Array(capacity * STATE), STATE).setUsage(DynamicDrawUsage);
    const tint = new InstancedBufferAttribute(new Float32Array(capacity * TINT), TINT).setUsage(DynamicDrawUsage);
    geometry.setAttribute("iState", state);
    geometry.setAttribute("iTint", tint);
    const treeData = treeAttribute(geometry, capacity, batch.treeGeometry, batch.treeData);
    const mesh = new InstancedMesh(geometry, materials.lit, capacity);
    // A uniform array would bake the capacity into the shader and compile one more every time a batch grows.
    mesh.instanceMatrix = new StorageInstancedBufferAttribute(capacity, 16).setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    mesh.castShadow = shadow;
    mesh.receiveShadow = !shadow;
    if (shadow && materials.depth) {
      mesh.customDepthMaterial = materials.depth;
      // Keep these instances for the shadow pass while skipping their regular draw.
      mesh.onBeforeRender = (_renderer, scene) => {
        if (scene.overrideMaterial && "isShadowPassMaterial" in scene.overrideMaterial) return;
        mesh.count = 0;
      };
      mesh.onAfterRender = () => {
        mesh.count = batch.count;
      };
    }
    // Only grow when the visible prefix fills up, not when another cell streams in.
    const slots = new Uint32Array(capacity);
    slots.fill(0xffffffff);
    if (batch.mesh) {
      mesh.instanceMatrix.array.set(batch.matrices);
      state.array.set(batch.state);
      tint.array.set(batch.tints);
      slots.set(batch.slots);
      this.drop(batch);
    }
    batch.slots = slots;
    batch.mesh = mesh;
    batch.capacity = capacity;
    batch.matrices = mesh.instanceMatrix.array as Float32Array;
    batch.state = state.array as Float32Array;
    batch.tints = tint.array as Float32Array;
    batch.treeData = treeData ? (treeData.array as Float32Array) : null;
    batch.attributes = treeData ? [mesh.instanceMatrix, state, tint, treeData] : [mesh.instanceMatrix, state, tint];
    this.group.add(mesh);
  }

  /** Frees what a batch has of its own; the model stays on the GPU for the others. */
  private drop({ mesh, level }: Batch): void {
    this.group.remove(mesh);
    for (const name of Object.keys(level.geometry.attributes)) mesh.geometry.deleteAttribute(name);
    mesh.geometry.setIndex(null);
    mesh.geometry.dispose();
    mesh.dispose();
  }

  /** Visibility and lamp changes preserve slot identities; transforms and source edits do not. */
  invalidate(name: string, change: "visibility" | "instances"): void {
    const species = this.species.get(name)!;
    if (species.pending === "clean") this.pending.add(species);
    if (species.pending !== "instances") species.pending = change;
  }

  /** @param lift how much further away trees change their level of detail. */
  update(camera: Camera, scale: number, lift: number): void {
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (scale === this.scale && lift === this.lift && this.projection.equals(this.previous)) {
      if (!this.pending.size) return;
      for (const species of this.pending) this.fill(species);
      this.pending.clear();
      return;
    }
    this.previous.copy(this.projection);
    this.scale = scale;
    this.lift = lift;
    this.frustum.setFromProjectionMatrix(this.projection, camera.coordinateSystem, camera.reversedDepth);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    for (const species of this.species.values()) {
      if (species.sources.size || species.pending !== "clean") this.fill(species);
    }
    if (this.pending.size) this.pending.clear();
  }

  private fill(species: Species): void {
    const { sources, batches, reach, shadowReach, tree, pending } = species;
    species.pending = "clean";
    const { eye, frustum, sphere } = this;
    const scale = tree ? this.scale * this.lift : this.scale;
    const scaledReach = reach * scale;
    const reachSquared = reach * reach * scale * scale;
    for (const batch of batches) {
      batch.count = 0;
      for (let i = 0; i < batch.dirty.length; i += 2) {
        batch.dirty[i] = Infinity;
        batch.dirty[i + 1] = -1;
      }
      if (pending === "instances") batch.slots.fill(0xffffffff);
    }
    let base = 0;
    for (const source of sources) {
      const { chunks } = source;
      for (let c = 0; c < chunks.length; c += CHUNK_SIZE) {
        sphere.center.fromArray(chunks, c);
        sphere.radius = chunks[c + 3]!;
        const range = scaledReach + sphere.radius;
        if (sphere.center.distanceToSquared(eye) > range * range) continue;
        const limit = sphere.radius + (shadowReach > 0 ? 20 : 0);
        const margin = clearance(frustum, sphere.center, limit);
        if (margin < -limit) continue;
        const inside = margin >= sphere.radius;
        for (let i = chunks[c + 4]!; i < chunks[c + 5]!; i++) {
          const at = i * 16;
          const height = source.height[i]!;
          const x = source.matrices[at + 12]!;
          const y = source.matrices[at + 13]! + height / 2;
          const z = source.matrices[at + 14]!;
          sphere.center.set(x, y, z);
          const squared = sphere.center.distanceToSquared(eye);
          if (squared > reachSquared) continue;
          sphere.radius = source.radius[i]!;
          const seen = inside || frustum.intersectsSphere(sphere);
          const distance = Math.sqrt(squared) / scale;
          if (!seen) {
            // Only a shadow batch can use an offscreen instance.
            if (distance >= shadowReach) continue;
            sphere.radius += Math.min(20, height * 1.8);
            if (!frustum.intersectsSphere(sphere)) continue;
          }
          for (const batch of batches) {
            if ((!seen && !batch.shadow) || distance >= batch.level.until || distance <= batch.level.from * (1 - BAND))
              continue;
            let fade = 1;
            if (distance > batch.level.until * (1 - BAND)) {
              fade = -Math.max(1e-3, (distance / batch.level.until - (1 - BAND)) / BAND);
            } else if (distance < batch.level.from) {
              fade = (distance / batch.level.from - (1 - BAND)) / BAND;
            }
            if (batch.count === batch.capacity) this.grow(batch, batch.capacity * 2);
            const n = batch.count++;
            const ordinal = base + i;
            if (batch.slots[n] !== ordinal) {
              batch.slots[n] = ordinal;
              for (let m = 0; m < 16; m++) batch.matrices[n * 16 + m] = source.matrices[at + m]!;
              for (let m = 0; m < TINT; m++) batch.tints[n * TINT + m] = source.tints[i * TINT + m]!;
              setTreeData(batch.treeData, source.matrices, n, at);
              mark(batch, 3, n);
              mark(batch, 0, n);
              mark(batch, 2, n);
            }
            const stateAt = n * STATE;
            const roundedFade = Math.fround(fade);
            const phase = source.state[i * 2]!;
            const variant = source.state[i * 2 + 1]!;
            if (
              batch.state[stateAt] !== roundedFade ||
              batch.state[stateAt + 1] !== phase ||
              batch.state[stateAt + 2] !== variant
            ) {
              batch.state[stateAt] = roundedFade;
              batch.state[stateAt + 1] = phase;
              batch.state[stateAt + 2] = variant;
              mark(batch, 1, n);
            }
          }
        }
      }
      base += source.count;
    }
    flush(batches);
  }

  dispose(): void {
    for (const { batches } of this.species.values()) {
      for (const batch of batches) {
        // The last one out frees the models too.
        this.group.remove(batch.mesh);
        batch.mesh.geometry.dispose();
        batch.mesh.dispose();
      }
    }
    this.species.clear();
    this.pending.clear();
  }
}
