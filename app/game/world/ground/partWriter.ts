import type { Part } from "./surfaces";
export type Point = [number, number, number];
export class PartWriter {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];

  quad(a: Point, b: Point, c: Point, d: Point, uv: number[]) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2];
    const vx = d[0] - a[0],
      vy = d[1] - a[1],
      vz = d[2] - a[2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const scale = 32767 / (Math.hypot(nx, ny, nz) || 1);
    const base = this.positions.length / 3;
    for (const p of [a, b, c, d]) {
      this.positions.push(...p);
      this.normals.push(nx * scale, ny * scale, nz * scale, 0);
    }
    this.uvs.push(...uv);
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  part(): Part {
    return {
      positions: new Float32Array(this.positions),
      normals: new Int16Array(this.normals),
      uvs: new Float32Array(this.uvs),
      indices: new Uint32Array(this.indices),
    };
  }
}
