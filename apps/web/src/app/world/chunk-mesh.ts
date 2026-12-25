import {
  BatchedMesh,
  Box3,
  type BufferGeometry,
  type Camera,
  Frustum,
  Material,
  Matrix4,
  type DataTexture,
  type Plane,
  Sphere,
  Vector3,
} from "three";
import type { Chunked } from "@arraona/engine";
import { runtime } from "@arraona/shared";
import { bindStaticBatch } from "./static-batch";

/** Longest shadow worth following when deciding which pieces may cast into view, in metres. */
const SHADOW_REACH = 180;

/** Shared by every mesh and free to change at any time. */
export const chunkSettings = { shadowDistance: 0 };

export interface ChunkOptions {
  material: Material;
  /** Material of the shadow pass. Without one the mesh casts none. */
  depth?: Material;
  order?: number;
  /** Pieces farther than this are left out, in metres. */
  drawn?: number;
  /** Pieces farther than this cast no shadow, in metres. */
  casts?: number;
}

/** What BatchedMesh keeps for the renderer: one draw call for a list of index ranges. */
interface MultiDraw {
  _multiDrawStarts: Int32Array;
  _multiDrawCounts: Int32Array;
  _multiDrawCount: number;
  _visibilityChanged: boolean;
  _multiDrawBytesPerElement: number;
  _mergedDrawStarts: Int32Array;
  _mergedDrawCounts: Int32Array;
  _mergedDrawInstanceCounts: Int32Array;
  _mergedDrawCount: number;
  _matricesTexture: DataTexture;
  _previousMatricesTexture: DataTexture | null;
  _indirectTexture: DataTexture;
}

export interface ChunkHierarchyNode {
  bounds: readonly number[];
  children: readonly number[];
  pieces: readonly number[];
}

const frustum = new Frustum();
const cascade = new Frustum();
const projection = new Matrix4();
const eye = new Vector3();
const closest = new Vector3();
const toSun = new Vector3();
const swept = new Box3();
const order: number[] = [];
const away: number[] = [];
const clipping = frustum.planes.slice();

/** Test the support corner. Swapping min and max tests the opposite corner for containment. */
function behind(plane: Plane, min: Vector3, max: Vector3) {
  const { x, y, z } = plane.normal;
  return x * (x < 0 ? min.x : max.x) + y * (y < 0 ? min.y : max.y) + z * (z < 0 ? min.z : max.z) + plane.constant < 0;
}

/** Return -1 for a rejected group. Only planes cutting the group can reject individual pieces. */
function clippingPlanes({ min, max }: Box3) {
  let count = 0;
  for (const plane of frustum.planes) {
    if (behind(plane, min, max)) return -1;
    if (behind(plane, max, min)) clipping[count++] = plane;
  }
  return count;
}

function outside({ min, max }: Box3, count: number) {
  for (let i = 0; i < count; i++) {
    if (behind(clipping[i]!, min, max)) return true;
  }
  return false;
}

/** Test the corner furthest outside each plane, not just the one nearest the interior. */
function containsBox(volume: Frustum, { min, max }: Box3): boolean {
  for (const plane of volume.planes) {
    if (behind(plane, max, min)) return false;
  }
  return true;
}

function withinReach({ min, max }: Box3, limitSq: number): boolean {
  const x = Math.max(Math.abs(min.x - eye.x), Math.abs(max.x - eye.x));
  const y = Math.max(Math.abs(min.y - eye.y), Math.abs(max.y - eye.y));
  const z = Math.max(Math.abs(min.z - eye.z), Math.abs(max.z - eye.z));
  return x * x + y * y + z * z < limitSq;
}

/**
 * Geometry of one material in one cell, drawn with a single call. Its pieces are culled in each pass. The buffers are
 * already on the GPU, so of BatchedMesh only the way it draws is used.
 */
export class ChunkMesh extends BatchedMesh {
  private readonly boxes: Box3[] = [];
  /** Pieces left out for now. */
  readonly hidden = new Set<number>();
  private readonly ranges: Uint32Array;
  private readonly drawnSq: number;
  private readonly castsSq: number;
  private hierarchy: { box: Box3; children: readonly number[]; pieces: readonly number[] }[] | undefined;
  private readonly gpuBatch: MultiDraw | undefined;

  constructor(geometry: BufferGeometry, { ranges, boxes }: Pick<Chunked, "ranges" | "boxes">, options: ChunkOptions) {
    super(ranges.length / 2, 1, 1, options.material);
    this.geometry = geometry;
    this.ranges = ranges;
    const all = new Box3();
    for (let i = 0; i < boxes.length; i += 6) {
      const box = new Box3(new Vector3().fromArray(boxes, i), new Vector3().fromArray(boxes, i + 3));
      this.boxes.push(box);
      all.union(box);
    }
    this.boundingBox = all;
    // Three tests this sphere independently for the scene and shadow render lists.
    this.boundingSphere = all.getBoundingSphere(new Sphere());
    // WebGPU sorts by the geometry sphere, not the mesh sphere used for culling.
    // The chunk bounds already enclose all vertices, including hidden pieces.
    if (runtime.webgpu) geometry.boundingSphere = this.boundingSphere;
    this.drawnSq = (options.drawn ?? Infinity) ** 2;
    this.castsSq = (options.casts ?? Infinity) ** 2;
    this.customDepthMaterial = options.depth;
    this.castShadow = options.depth !== undefined;
    this.receiveShadow = true;
    this.renderOrder = options.order ?? 0;
    this.matrixAutoUpdate = false;
    if (runtime.webgpu) {
      // Three r187 issues one indexed draw per merged range, using firstInstance to
      // look up a transform. The zero-filled lookup points every range at identity.
      const batch = (this.gpuBatch = this as unknown as MultiDraw);
      // Batch.js otherwise rebuilds ranges from Three's unused instance table
      // after onBeforeRender has already selected our world pieces.
      this.perObjectFrustumCulled = this.sortObjects = batch._visibilityChanged = false;
      batch._multiDrawBytesPerElement = Uint32Array.BYTES_PER_ELEMENT;
      batch._mergedDrawStarts = batch._multiDrawStarts;
      batch._mergedDrawCounts = batch._multiDrawCounts;
      batch._mergedDrawInstanceCounts.fill(1);
      bindStaticBatch(batch);
    }
  }

  /** The caller supplies only hierarchy data validated against this geometry. */
  setHierarchy(nodes: readonly ChunkHierarchyNode[]) {
    this.hierarchy = nodes.length
      ? nodes.map(({ bounds, children, pieces }) => ({
          box: new Box3(new Vector3().fromArray(bounds), new Vector3().fromArray(bounds, 3)),
          children,
          pieces,
        }))
      : undefined;
  }

  /** Reads the camera in the coordinates of the cell. */
  private look(camera: Camera) {
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld);
    frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
    const cell = this.matrixWorld.elements;
    eye.setFromMatrixPosition(camera.matrixWorld);
    eye.x -= cell[12]!;
    eye.y -= cell[13]!;
    eye.z -= cell[14]!;
  }

  override onBeforeRender(...[, scene, camera]: Parameters<BatchedMesh["onBeforeRender"]>) {
    this.look(camera);
    order.length = 0;
    // The union encloses every piece, so an entirely offscreen mesh needs no per-piece tests.
    const bounds = this.boundingBox!;
    const count = clippingPlanes(bounds);
    const shadow = !!this.gpuBatch && !!scene?.overrideMaterial;
    if (
      count >= 0 &&
      (shadow || this.drawnSq === Infinity || bounds.clampPoint(eye, closest).distanceToSquared(eye) < this.drawnSq)
    )
      this.collectVisible(this.boxes.length === 1 ? 0 : count, shadow);
    this.draw();
    if (this.gpuBatch) this.gpuBatch._mergedDrawCount = this.gpuBatch._multiDrawCount;
  }

  private collectVisible(planeCount: number, shadow: boolean) {
    if (shadow) {
      for (let i = 0; i < this.boxes.length; i++) {
        if (!this.hidden.has(i) && !outside(this.boxes[i]!, planeCount)) order.push(i);
      }
      return;
    }
    if (this.hierarchy) {
      this.collectNode(0, planeCount);
    } else {
      for (let i = 0; i < this.boxes.length; i++) this.collectPiece(i, planeCount);
    }
  }

  private collectNode(index: number, planeCount: number) {
    const node = this.hierarchy![index]!;
    if (!frustum.intersectsBox(node.box) || node.box.clampPoint(eye, closest).distanceToSquared(eye) >= this.drawnSq)
      return;
    for (const piece of node.pieces) this.collectPiece(piece, planeCount);
    for (const child of node.children) this.collectNode(child, planeCount);
  }

  private collectPiece(i: number, planeCount: number) {
    const box = this.boxes[i]!;
    if ((this.hidden.size && this.hidden.has(i)) || outside(box, planeCount)) return;
    const distance = box.clampPoint(eye, closest).distanceToSquared(eye);
    if (distance >= this.drawnSq) return;
    away[i] = distance;
    // The nearest first, so that they hide what lies behind them before it is shaded.
    let k = order.length;
    while (k > 0 && away[order[k - 1]!]! > distance) {
      order[k] = order[k - 1]!;
      k--;
    }
    order[k] = i;
  }

  override onBeforeShadow(...[, , camera, shadowCamera]: Parameters<BatchedMesh["onBeforeShadow"]>) {
    // The WebGPU shadow pass also calls onBeforeRender with the light camera.
    if (this.gpuBatch) return;
    this.look(camera);
    projection
      .multiplyMatrices(shadowCamera.projectionMatrix, shadowCamera.matrixWorldInverse)
      .multiply(this.matrixWorld);
    cascade.setFromProjectionMatrix(projection, shadowCamera.coordinateSystem, shadowCamera.reversedDepth);
    const target = this as unknown as MultiDraw;
    const distanceSq = chunkSettings.shadowDistance ** 2;
    const bounds = this.boundingBox!;
    // Each swept shadow contains its caster. A fully visible group needs no per-piece tests.
    const allVisible =
      this.boxes.length >= 8 &&
      withinReach(bounds, Math.min(this.castsSq, distanceSq)) &&
      containsBox(frustum, bounds) &&
      containsBox(cascade, bounds);
    if (!allVisible) {
      toSun.setFromMatrixColumn(shadowCamera.matrixWorld, 2).normalize();
      // The union is at least as tall as every piece, so its swept box encloses all their shadows.
      if (this.boxes.length > 1 && !this.shades(bounds, distanceSq)) {
        target._multiDrawCount = 0;
        return;
      }
    }
    target._multiDrawCount = 0;
    for (let i = 0; i < this.boxes.length; i++) {
      if (this.hidden.size && this.hidden.has(i)) continue;
      if (!allVisible && !this.shades(this.boxes[i]!, distanceSq)) continue;
      this.append(target, i);
    }
  }

  private draw() {
    const target = this as unknown as MultiDraw;
    target._multiDrawCount = 0;
    for (const i of order) this.append(target, i);
  }

  /** Merge only forward neighbours in submission order, preserving depth order and hidden gaps. */
  private append(target: MultiDraw, i: number) {
    const start = this.ranges[i * 2]! * Uint32Array.BYTES_PER_ELEMENT;
    const size = this.ranges[i * 2 + 1]!;
    if (!size) return;
    const last = target._multiDrawCount - 1;
    if (
      last >= 0 &&
      target._multiDrawStarts[last]! + target._multiDrawCounts[last]! * Uint32Array.BYTES_PER_ELEMENT === start
    ) {
      target._multiDrawCounts[last]! += size;
    } else {
      target._multiDrawStarts[last + 1] = start;
      target._multiDrawCounts[last + 1] = size;
      target._multiDrawCount++;
    }
  }

  /** A piece casts into view only if its box, dragged along the sunlight down to the ground, is in view. */
  private shades(box: Box3, distanceSq: number) {
    if (
      !cascade.intersectsBox(box) ||
      (this.castsSq !== Infinity && box.clampPoint(eye, closest).distanceToSquared(eye) >= this.castsSq)
    )
      return false;
    const reach = Math.min(SHADOW_REACH, (box.max.y - box.min.y) / Math.max(0.05, toSun.y));
    const x = -toSun.x * reach;
    const z = -toSun.z * reach;
    swept.copy(box);
    swept.min.x += Math.min(0, x);
    swept.max.x += Math.max(0, x);
    swept.min.z += Math.min(0, z);
    swept.max.z += Math.max(0, z);
    return swept.clampPoint(eye, closest).distanceToSquared(eye) < distanceSq && frustum.intersectsBox(swept);
  }
}

/** For shaders of meshes drawn this way: pieces are built in place, so they need no matrix lookup per vertex. */
export const unmoved = (vertexShader: string) =>
  vertexShader.replace(
    "#include <batching_vertex>",
    "#ifdef USE_BATCHING\nconst mat4 batchingMatrix = mat4( 1.0 );\n#endif",
  );
