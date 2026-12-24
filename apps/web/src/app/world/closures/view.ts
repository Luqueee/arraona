import {
  BoxGeometry,
  type BufferGeometry,
  type Camera,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  type Group,
  InstancedMesh,
  MathUtils,
  type Matrix4,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CellId } from "@arraona/shared";
import { cells, groundHeight, type LoadedCell } from "~/shared/world";
import { type Closure, closuresOf } from "./closures";

/** Metres of street that one barrier closes. */
const BARRIER = 2;
/** Seen up to here, metres. */
const REACH = 420;
/** The camera moves this far before the barriers around it are looked up again, metres. */
const STEP = 25;
const MOST = 400;

/** Parts of the picture, as fractions from its top left corner. */
type Region = readonly [u: number, v: number, width: number, height: number];
const STRIPES: Region = [0, 0, 1, 0.2];
const NOTICE: Region = [0, 0.22, 1, 0.64];
const PLAIN: Region = [0.02, 0.92, 0.02, 0.04];

const STEEL = "#8d9194";
const RUBBER = "#25262a";
const YELLOW = "#e0a800";

function paintPicture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  const width = (canvas.width = 1024);
  const height = (canvas.height = 512);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas unavailable");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);

  context.save();
  context.beginPath();
  context.rect(0, 0, width, height * STRIPES[3]);
  context.clip();
  context.fillStyle = "#e9e7e0";
  context.fillRect(0, 0, width, height * STRIPES[3]);
  context.fillStyle = "#c01f1b";
  const stripe = width / 12;
  for (let x = -2 * stripe; x < width + stripe; x += 2 * stripe) {
    context.beginPath();
    context.moveTo(x, height * STRIPES[3]);
    context.lineTo(x + stripe, height * STRIPES[3]);
    context.lineTo(x + 2 * stripe, 0);
    context.lineTo(x + stripe, 0);
    context.fill();
  }
  context.restore();

  const top = height * NOTICE[1];
  const tall = height * NOTICE[3];
  context.fillStyle = "#f2b90c";
  context.fillRect(0, top, width, tall);
  context.strokeStyle = "#17171a";
  context.lineWidth = 12;
  context.beginPath();
  context.roundRect(16, top + 16, width - 32, tall - 32, 22);
  context.stroke();
  // Closed to all vehicles: a white disc with a red ring.
  context.beginPath();
  context.arc(185, top + tall / 2, 112, 0, 2 * Math.PI);
  context.fillStyle = "#c01f1b";
  context.fill();
  context.beginPath();
  context.arc(185, top + tall / 2, 78, 0, 2 * Math.PI);
  context.fillStyle = "#f4f3ee";
  context.fill();
  context.fillStyle = "#17171a";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = '700 142px "Helvetica Neue", Arial, sans-serif';
  context.fillText("CALLE", 655, top + tall * 0.31, 640);
  context.fillText("CORTADA", 655, top + tall * 0.71, 640);

  const picture = new CanvasTexture(canvas);
  picture.colorSpace = SRGBColorSpace;
  picture.anisotropy = 8;
  return picture;
}

/** A shape in one colour. With a region, that part of the picture covers its front, and also its back if wanted. */
function part(
  shape: BufferGeometry,
  [x, y, z]: readonly [number, number, number],
  color: string,
  front = PLAIN,
  back = PLAIN,
) {
  const uv = shape.getAttribute("uv");
  const normal = shape.getAttribute("normal");
  const tint = new Color(color);
  const colors = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) {
    const nz = normal.getZ(i);
    const [u, v, width, height] = nz > 0.9 ? front : nz < -0.9 ? back : PLAIN;
    uv.setXY(i, u + uv.getX(i) * width, 1 - v - (1 - uv.getY(i)) * height);
    tint.toArray(colors, i * 3);
  }
  shape.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return shape.translate(x, y, z);
}

/** Models face +Z, where the driver comes from, and stand on the ground at the origin. */
function barrier(): BufferGeometry {
  return mergeGeometries([
    ...[-0.78, 0.78].flatMap((x) => [
      part(new BoxGeometry(0.05, 1.06, 0.04), [x, 0.55, 0], STEEL),
      part(new BoxGeometry(0.16, 0.1, 0.62), [x, 0.05, 0], RUBBER),
    ]),
    ...[0.9, 0.5].map((y) => part(new BoxGeometry(1.94, 0.24, 0.035), [0, y, 0.035], "#ffffff", STRIPES, STRIPES)),
    part(new BoxGeometry(0.17, 0.13, 0.08), [-0.78, 1.13, 0.02], YELLOW),
  ]);
}

function notice(): BufferGeometry {
  return mergeGeometries([
    ...[-0.7, 0.7].flatMap((x) => [
      part(new BoxGeometry(0.05, 1.86, 0.05), [x, 0.95, -0.24], STEEL),
      part(new BoxGeometry(0.2, 0.09, 0.56), [x, 0.045, -0.34], RUBBER),
    ]),
    part(new BoxGeometry(2.1, 0.67, 0.02), [0, 1.62, -0.2], "#ffffff", NOTICE),
    // The bare metal behind.
    part(new BoxGeometry(2.1, 0.67, 0.004), [0, 1.62, -0.213], STEEL),
  ]);
}

/** Copies of one model, filled anew whenever the player has moved on. */
function copies(shape: BufferGeometry, material: MeshStandardMaterial, shadow: boolean): InstancedMesh {
  const mesh = new InstancedMesh(shape, material, MOST);
  mesh.count = 0;
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  // They stand all around the player.
  mesh.frustumCulled = false;
  return mesh;
}

/** The barriers across the streets that the end of the map cuts. */
export class ClosuresView {
  private readonly closures = new Map<CellId, Closure[]>();
  private readonly paint = new MeshStandardMaterial({ map: paintPicture(), vertexColors: true, roughness: 0.55 });
  private readonly glass = new MeshStandardMaterial({ color: "#d98a12", emissive: "#ff5e00", roughness: 0.25 });
  private readonly barriers = copies(barrier(), this.paint, true);
  private readonly notices = copies(notice(), this.paint, true);
  private readonly lamps = copies(
    new CylinderGeometry(0.085, 0.085, 0.12, 20).rotateX(Math.PI / 2).translate(-0.78, 1.27, 0.02),
    this.glass,
    false,
  );
  private readonly place = new Object3D();
  private readonly matrices = new Map<Closure, { barriers: Matrix4[]; notice: Matrix4 | null }>();
  private visible: Closure[] = [];
  private nextVisible: Closure[] = [];
  private dirty = true;
  private readonly silence: () => void;
  private x = Infinity;
  private z = Infinity;

  constructor(private readonly parent: Group) {
    parent.add(this.barriers, this.notices, this.lamps);
    this.place.rotation.order = "YXZ";
    const arrive = (cell: LoadedCell) => {
      this.closures.set(cell.id, closuresOf(cell));
      this.invalidate();
    };
    for (const cell of cells.loaded.values()) arrive(cell);
    this.silence = cells.subscribe({
      arrive,
      leave: ({ id }) => {
        this.closures.delete(id);
        this.invalidate();
      },
    });
  }

  update(camera: Camera, time: number, timeOfDay: number) {
    const { smoothstep } = MathUtils;
    const night = 1 - smoothstep(timeOfDay, 6.75, 7.25) * (1 - smoothstep(timeOfDay, 19.75, 20.25));
    this.glass.emissiveIntensity = night * (0.7 + 0.35 * Math.sin(time * 5));
    const { x, z } = camera.position;
    if (Math.hypot(x - this.x, z - this.z) < STEP) return;
    this.x = x;
    this.z = z;
    const visible = this.nextVisible;
    visible.length = 0;
    for (const list of this.closures.values())
      for (const closure of list) if (Math.hypot(closure.x - x, closure.z - z) < REACH) visible.push(closure);
    if (
      !this.dirty &&
      visible.length === this.visible.length &&
      visible.every((closure, i) => closure === this.visible[i])
    )
      return;
    this.dirty = false;
    this.nextVisible = this.visible;
    this.visible = visible;
    this.barriers.count = this.notices.count = 0;
    for (const closure of visible) this.stand(closure);
    this.lamps.count = this.barriers.count;
    for (const mesh of [this.barriers, this.notices, this.lamps]) mesh.instanceMatrix.needsUpdate = true;
  }

  private invalidate() {
    this.x = Infinity;
    this.dirty = true;
    this.matrices.clear();
  }

  private stand(closure: Closure) {
    let matrices = this.matrices.get(closure);
    if (!matrices) {
      matrices = { barriers: [], notice: null };
      this.matrices.set(closure, matrices);
    }
    const width = closure.left + closure.right;
    const count = Math.max(1, Math.floor(width / BARRIER));
    for (let i = 0; i < count && this.barriers.count < MOST; i++) {
      let matrix = matrices.barriers[i];
      if (!matrix) {
        this.put(closure, ((i + 0.5) / count) * width - closure.left, 0.05 * Math.sin(closure.x + i * 2.4));
        matrix = this.place.matrix.clone();
        matrices.barriers.push(matrix);
      }
      this.barriers.setMatrixAt(this.barriers.count, matrix);
      this.lamps.setMatrixAt(this.barriers.count++, matrix);
    }
    if (Math.min(closure.left, closure.right) < 1.2 || this.notices.count >= MOST) return;
    if (!matrices.notice) {
      this.put(closure, 0, 0);
      matrices.notice = this.place.matrix.clone();
    }
    this.notices.setMatrixAt(this.notices.count++, matrices.notice);
  }

  /** Sets `place` to a point of the row, level with the ground from side to side. */
  private put({ x, z, heading }: Closure, aside: number, turn: number) {
    const { place } = this;
    const [rx, rz] = [Math.cos(heading), -Math.sin(heading)];
    const left = groundHeight(x + rx * (aside - 0.8), z + rz * (aside - 0.8));
    const right = groundHeight(x + rx * (aside + 0.8), z + rz * (aside + 0.8));
    place.position.set(x + rx * aside, (left + right) / 2, z + rz * aside);
    place.rotation.set(0, heading + turn, Math.atan2(right - left, 1.6));
    place.updateMatrix();
  }

  dispose() {
    this.silence();
    for (const mesh of [this.barriers, this.notices, this.lamps]) {
      this.parent.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.paint.map?.dispose();
    this.paint.dispose();
    this.glass.dispose();
  }
}
