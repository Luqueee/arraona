import { BatchedMesh, Box3, type BufferGeometry, type Camera, Frustum, type Material, Matrix4, Sphere, Vector3 } from "three";
import type { Chunked } from "./chunked";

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
}

const frustum = new Frustum();
const cascade = new Frustum();
const projection = new Matrix4();
const eye = new Vector3();
const toSun = new Vector3();
const swept = new Box3();
const order: number[] = [];
const away: number[] = [];

/**
 * Geometry of one material in one cell, drawn with a single call. Its pieces are culled in each pass. The buffers are
 * already on the GPU, so of BatchedMesh only the way it draws is used.
 */
export class ChunkMesh extends BatchedMesh {
  private readonly boxes: Box3[] = [];
  /** Pieces left out for now. */
  readonly hidden = new Set<number>();
  private readonly ranges: Uint32Array;
  private readonly drawn: number;
  private readonly casts: number;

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
    this.boundingSphere = all.getBoundingSphere(new Sphere());
    this.drawn = options.drawn ?? Infinity;
    this.casts = options.casts ?? Infinity;
    this.customDepthMaterial = options.depth;
    this.castShadow = options.depth !== undefined;
    this.receiveShadow = true;
    this.renderOrder = options.order ?? 0;
    this.matrixAutoUpdate = false;
    this.frustumCulled = false;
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

  override onBeforeRender(...[, , camera]: Parameters<BatchedMesh["onBeforeRender"]>) {
    this.look(camera);
    order.length = 0;
    // The union encloses every piece, so an entirely offscreen mesh needs no per-piece tests.
    if (!frustum.intersectsBox(this.boundingBox!)) {
      this.draw();
      return;
    }
    for (let i = 0; i < this.boxes.length; i++) {
      const box = this.boxes[i]!;
      if (!frustum.intersectsBox(box) || this.hidden.has(i)) continue;
      const distance = box.distanceToPoint(eye);
      if (distance >= this.drawn) continue;
      away[i] = distance;
      // The nearest first, so that they hide what lies behind them before it is shaded.
      let k = order.length;
      while (k > 0 && away[order[k - 1]!]! > distance) {
        order[k] = order[k - 1]!;
        k--;
      }
      order[k] = i;
    }
    this.draw();
  }

  override onBeforeShadow(...[, , camera, shadowCamera]: Parameters<BatchedMesh["onBeforeShadow"]>) {
    this.look(camera);
    projection.multiplyMatrices(shadowCamera.projectionMatrix, shadowCamera.matrixWorldInverse).multiply(this.matrixWorld);
    cascade.setFromProjectionMatrix(projection, shadowCamera.coordinateSystem, shadowCamera.reversedDepth);
    order.length = 0;
    // This is the shadow camera's frustum, not the viewer's: offscreen pieces may still cast into view.
    if (!cascade.intersectsBox(this.boundingBox!)) {
      this.draw();
      return;
    }
    toSun.setFromMatrixColumn(shadowCamera.matrixWorld, 2).normalize();
    for (let i = 0; i < this.boxes.length; i++) if (!this.hidden.has(i) && this.shades(this.boxes[i]!)) order.push(i);
    this.draw();
  }

  private draw() {
    const target = this as unknown as MultiDraw;
    let count = 0;
    for (const i of order) {
      target._multiDrawStarts[count] = this.ranges[i * 2]! * Uint32Array.BYTES_PER_ELEMENT;
      target._multiDrawCounts[count++] = this.ranges[i * 2 + 1]!;
    }
    target._multiDrawCount = count;
  }

  /** A piece casts into view only if its box, dragged along the sunlight down to the ground, is in view. */
  private shades(box: Box3) {
    if (!cascade.intersectsBox(box) || (this.casts !== Infinity && box.distanceToPoint(eye) >= this.casts)) return false;
    const reach = Math.min(SHADOW_REACH, (box.max.y - box.min.y) / Math.max(0.05, toSun.y));
    const x = -toSun.x * reach;
    const z = -toSun.z * reach;
    swept.copy(box);
    swept.min.x += Math.min(0, x);
    swept.max.x += Math.max(0, x);
    swept.min.z += Math.min(0, z);
    swept.max.z += Math.max(0, z);
    return swept.distanceToPoint(eye) < chunkSettings.shadowDistance && frustum.intersectsBox(swept);
  }
}

/** For shaders of meshes drawn this way: pieces are built in place, so they need no matrix lookup per vertex. */
export const unmoved = (vertexShader: string) =>
  vertexShader.replace("#include <batching_vertex>", "#ifdef USE_BATCHING\nconst mat4 batchingMatrix = mat4( 1.0 );\n#endif");
