import { Matrix4, Quaternion, Vector3 } from "three";
import type { PropField } from "./field";
import type { Instances } from "~/shared/world";

const NONE = -1;
/** A slot is drawn as one model, or as a tree and its card for afar. */
const LAYERS = 2;

interface Shelf {
  name: string;
  instances: Instances;
  /** Slot and layer of every copy, as slot * LAYERS + layer. */
  owners: Int16Array;
}

const matrix = new Matrix4();
const local = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const one = new Vector3(1, 1, 1);

/** Copies that move about: the broken things and their pieces. Room for all of them is made beforehand. */
export class LooseCopies {
  private readonly shelves = new Map<string, Shelf>();
  /** By slot and layer: where its copy is, and how that sits in the frame of the piece. */
  private readonly shelfOf: (Shelf | null)[];
  private readonly indexOf: Int16Array;
  private readonly locals: Float32Array;

  constructor(
    private readonly field: PropField,
    names: Iterable<string>,
    slots: number,
  ) {
    this.shelfOf = Array<Shelf | null>(slots * LAYERS).fill(null);
    this.indexOf = new Int16Array(slots * LAYERS).fill(NONE);
    this.locals = new Float32Array(slots * LAYERS * 16);
    for (const name of names) {
      const instances: Instances = {
        matrices: new Float32Array(slots * 16),
        state: new Float32Array(slots * 2),
        tints: new Float32Array(slots * 3),
        radius: new Float32Array(slots),
        height: new Float32Array(slots),
        props: new Uint16Array(),
        count: slots,
        // One chunk that is always in view.
        chunks: Float32Array.of(0, 0, 0, 1e9, 0, 0),
      };
      this.shelves.set(name, { name, instances, owners: new Int16Array(slots) });
      field.add(name, instances);
    }
  }

  /** Draws `name` for a slot. `linear` holds its scale and rotation, column-major, in the frame of the piece. */
  show(
    slot: number,
    layer: number,
    name: string,
    linear: Matrix4,
    variant: number,
    tint: ArrayLike<number>,
    tintAt: number,
    radius: number,
  ) {
    const shelf = this.shelves.get(name);
    if (!shelf) return;
    const own = slot * LAYERS + layer;
    const { instances, owners } = shelf;
    const i = instances.chunks[5]!++;
    owners[i] = own;
    this.shelfOf[own] = shelf;
    this.indexOf[own] = i;
    linear.toArray(this.locals, own * 16);
    // Below zero: its lamps are out.
    instances.state[i * 2] = -1;
    instances.state[i * 2 + 1] = variant;
    for (let k = 0; k < 3; k++) instances.tints[i * 3 + k] = tint[tintAt + k]!;
    instances.radius[i] = radius;
    instances.height[i] = 0.01;
    this.field.invalidate(name, "instances");
  }

  move(slot: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number) {
    matrix.compose(position.set(x, y, z), rotation.set(qx, qy, qz, qw), one);
    for (let layer = 0; layer < LAYERS; layer++) {
      const own = slot * LAYERS + layer;
      const shelf = this.shelfOf[own];
      if (!shelf) continue;
      local
        .fromArray(this.locals, own * 16)
        .premultiply(matrix)
        .toArray(shelf.instances.matrices, this.indexOf[own]! * 16);
      this.field.invalidate(shelf.name, "instances");
    }
  }

  clear(slot: number) {
    for (let layer = 0; layer < LAYERS; layer++) {
      const own = slot * LAYERS + layer;
      const shelf = this.shelfOf[own];
      if (!shelf) continue;
      const { instances, owners } = shelf;
      const i = this.indexOf[own]!;
      const last = --instances.chunks[5]!;
      if (i !== last) {
        instances.matrices.copyWithin(i * 16, last * 16, last * 16 + 16);
        instances.state.copyWithin(i * 2, last * 2, last * 2 + 2);
        instances.tints.copyWithin(i * 3, last * 3, last * 3 + 3);
        instances.radius[i] = instances.radius[last]!;
        owners[i] = owners[last]!;
        this.indexOf[owners[i]!] = i;
      }
      this.shelfOf[own] = null;
      this.indexOf[own] = NONE;
      this.field.invalidate(shelf.name, "instances");
    }
  }
}
