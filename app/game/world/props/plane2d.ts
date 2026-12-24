import type { Ring } from "../../contracts";

export function inRing(ring: Ring, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!;
    const zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi) + ring[i]!) inside = !inside;
  }
  return inside;
}

export interface Shape {
  ring: Ring;
  holes: Ring[];
}

export const inShape = ({ ring, holes }: Shape, x: number, z: number): boolean =>
  inRing(ring, x, z) && !holes.some((hole) => inRing(hole, x, z));

/** Uniform grid over the map listing which shapes touch each cell. */
export class ShapeIndex<T extends Shape> {
  private readonly cells = new Map<number, T[]>();

  constructor(
    readonly shapes: readonly T[],
    private readonly size = 20,
  ) {
    for (const shape of shapes) {
      let x0 = Infinity;
      let z0 = Infinity;
      let x1 = -Infinity;
      let z1 = -Infinity;
      for (let i = 0; i < shape.ring.length; i += 2) {
        x0 = Math.min(x0, shape.ring[i]!);
        x1 = Math.max(x1, shape.ring[i]!);
        z0 = Math.min(z0, shape.ring[i + 1]!);
        z1 = Math.max(z1, shape.ring[i + 1]!);
      }
      for (let cx = this.cell(x0); cx <= this.cell(x1); cx++) {
        for (let cz = this.cell(z0); cz <= this.cell(z1); cz++) {
          const key = this.key(cx, cz);
          const list = this.cells.get(key);
          if (list) list.push(shape);
          else this.cells.set(key, [shape]);
        }
      }
    }
  }

  private cell(v: number): number {
    return Math.floor(v / this.size);
  }

  private key(cx: number, cz: number): number {
    return (cx + 512) * 1024 + cz + 512;
  }

  at(x: number, z: number): T | undefined {
    return this.near(x, z).find((shape) => inShape(shape, x, z));
  }

  /** Shapes whose bounding box touches the grid cell of the point. */
  near(x: number, z: number): readonly T[] {
    return this.cells.get(this.key(this.cell(x), this.cell(z))) ?? [];
  }
}
