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
import { CHUNK_SIZE, type Instances } from "./placement";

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

interface Batch {
  mesh: InstancedMesh;
  level: Level;
  materials: LayerMaterials;
  matrices: Float32Array;
  state: Float32Array;
  tints: Float32Array;
  attributes: InstancedBufferAttribute[];
  capacity: number;
  count: number;
  shadow: boolean;
}

interface Species {
  sources: Set<Instances>;
  batches: Batch[];
  reach: number;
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

  constructor(private readonly group: Group) {}

  /** Says how the copies called `name` look. */
  define(name: string, levels: Level[], materials: LayerMaterials, shadows: Level[], tree = false): void {
    const batches = [
      ...levels.map((level) => this.batch(level, materials, false)),
      ...shadows.map((level) => this.batch(level, materials, true)),
    ];
    this.species.set(name, { sources: new Set(), batches, reach: Math.max(...batches.map((b) => b.level.until)), tree });
  }

  add(name: string, source: Instances): void {
    this.species.get(name)!.sources.add(source);
    this.invalidate();
  }

  remove(name: string, source: Instances): void {
    this.species.get(name)!.sources.delete(source);
    this.invalidate();
  }

  private batch(level: Level, materials: LayerMaterials, shadow: boolean): Batch {
    const batch = { level, materials, shadow, count: 0 } as Batch;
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
    const mesh = new InstancedMesh(geometry, materials.lit, capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    mesh.castShadow = shadow;
    mesh.receiveShadow = !shadow;
    if (shadow && materials.depth) {
      mesh.customDepthMaterial = materials.depth;
      // Shadow-only: three has no such flag, but a draw of zero instances is skipped before it reaches the GPU.
      mesh.onBeforeRender = () => {
        mesh.count = 0;
      };
      mesh.onAfterRender = () => {
        mesh.count = batch.count;
      };
    }
    // Only grow when the visible prefix fills up, not when another cell streams in.
    if (batch.mesh) {
      mesh.instanceMatrix.array.set(batch.matrices);
      state.array.set(batch.state);
      tint.array.set(batch.tints);
      this.drop(batch);
    }
    batch.mesh = mesh;
    batch.capacity = capacity;
    batch.matrices = mesh.instanceMatrix.array as Float32Array;
    batch.state = state.array as Float32Array;
    batch.tints = tint.array as Float32Array;
    batch.attributes = [mesh.instanceMatrix, state, tint];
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

  /** Redraw on the next update even if the camera stands still. */
  invalidate(): void {
    this.scale = 0;
  }

  /** @param lift how much further away trees change their level of detail. */
  update(camera: Camera, scale: number, lift: number): void {
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (scale === this.scale && lift === this.lift && this.projection.equals(this.previous)) return;
    this.previous.copy(this.projection);
    this.scale = scale;
    this.lift = lift;
    this.frustum.setFromProjectionMatrix(this.projection, camera.coordinateSystem, camera.reversedDepth);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    for (const species of this.species.values()) this.fill(species);
  }

  private fill({ sources, batches, reach, tree }: Species): void {
    const { eye, frustum, sphere } = this;
    const scale = tree ? this.scale * this.lift : this.scale;
    for (const batch of batches) batch.count = 0;
    for (const source of sources) {
      const { chunks } = source;
      for (let c = 0; c < chunks.length; c += CHUNK_SIZE) {
        sphere.center.fromArray(chunks, c);
        sphere.radius = chunks[c + 3]!;
        const range = reach * scale + sphere.radius;
        if (sphere.center.distanceToSquared(eye) > range * range) continue;
        sphere.radius += 20;
        if (!frustum.intersectsSphere(sphere)) continue;
        for (let i = chunks[c + 4]!; i < chunks[c + 5]!; i++) {
          const at = i * 16;
          const height = source.height[i]!;
          const x = source.matrices[at + 12]!;
          const y = source.matrices[at + 13]! + height / 2;
          const z = source.matrices[at + 14]!;
          sphere.center.set(x, y, z);
          const squared = sphere.center.distanceToSquared(eye);
          if (squared > reach * reach * scale * scale) continue;
          sphere.radius = source.radius[i]!;
          const seen = frustum.intersectsSphere(sphere);
          // Something just out of view can still throw its shadow into it.
          sphere.radius += Math.min(20, height * 1.8);
          const shades = seen || frustum.intersectsSphere(sphere);
          if (!shades) continue;
          const distance = Math.sqrt(squared) / scale;
          for (const batch of batches) {
            if (!(batch.shadow ? shades : seen) || distance >= batch.level.until || distance <= batch.level.from * (1 - BAND)) continue;
            let fade = 1;
            if (distance > batch.level.until * (1 - BAND)) {
              fade = -Math.max(1e-3, (distance / batch.level.until - (1 - BAND)) / BAND);
            } else if (distance < batch.level.from) {
              fade = (distance / batch.level.from - (1 - BAND)) / BAND;
            }
            if (batch.count === batch.capacity) this.grow(batch, batch.capacity * 2);
            const n = batch.count++;
            for (let m = 0; m < 16; m++) batch.matrices[n * 16 + m] = source.matrices[at + m]!;
            batch.state[n * STATE] = fade;
            batch.state[n * STATE + 1] = source.state[i * 2]!;
            batch.state[n * STATE + 2] = source.state[i * 2 + 1]!;
            for (let m = 0; m < TINT; m++) batch.tints[n * TINT + m] = source.tints[i * TINT + m]!;
          }
        }
      }
    }
    for (const batch of batches) {
      batch.mesh.count = batch.count;
      batch.mesh.visible = batch.count > 0;
      if (batch.count === 0) continue;
      for (const attribute of batch.attributes) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, batch.count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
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
  }
}
