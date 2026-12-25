import { Matrix4 } from "three";

export interface Kn5Mesh {
  positions: Float32Array;
  normals: Float32Array;
  uv: Float32Array;
  indices: Uint16Array;
  material: number;
}

export interface Kn5Node {
  name: string;
  path: string;
  world: Matrix4;
  active: boolean;
  mesh?: Kn5Mesh;
}

export interface Kn5Material {
  name: string;
  shader: string;
  diffuse: string;
}

export interface Kn5File {
  textures: Map<string, Uint8Array<ArrayBuffer>>;
  materials: Kn5Material[];
  nodes: Kn5Node[];
}

class Reader {
  private offset = 0;
  private readonly view: DataView;
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  /** Read directly from the source buffer without copying the model. */
  constructor(private readonly buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
  }

  /** Bytes still available for the next field or collection. */
  get remaining(): number {
    return this.buffer.byteLength - this.offset;
  }

  /** Reserve a bounded byte range and return its starting offset. */
  take(size: number): number {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.remaining) {
      throw new Error("Invalid or truncated KN5 file");
    }
    const start = this.offset;
    this.offset += size;
    return start;
  }

  /** Read one unsigned flag or tag byte. */
  u8(): number {
    return this.view.getUint8(this.take(1));
  }
  /** Read a little-endian 16-bit index. */
  u16(): number {
    return this.view.getUint16(this.take(2), true);
  }
  /** Read a little-endian unsigned field. */
  u32(): number {
    return this.view.getUint32(this.take(4), true);
  }
  /** Reject non-finite floats before they reach geometry or transforms. */
  f32(): number {
    const value = this.view.getFloat32(this.take(4), true);
    if (!Number.isFinite(value)) throw new Error("Invalid KN5 float");
    return value;
  }
  /** Bound the collection size by the minimum encoded size of each entry. */
  count(minimumBytes: number): number {
    const count = this.u32();
    if (count > Math.floor(this.remaining / minimumBytes)) throw new Error("Invalid KN5 count");
    return count;
  }
  /** Decode a length-prefixed UTF-8 string, rejecting malformed sequences. */
  text(): string {
    const length = this.u32();
    if (length >= 65536) throw new Error("Invalid KN5 string length");
    return this.decoder.decode(new Uint8Array(this.buffer, this.take(length), length));
  }
  /** Return a view into the original buffer for an embedded payload. */
  bytes(length: number): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.buffer, this.take(length), length);
  }
}

function readTextures(r: Reader) {
  const textures = new Map<string, Uint8Array<ArrayBuffer>>();
  for (let i = 0, count = r.count(12); i < count; i++) {
    r.u32();
    const name = r.text().toLowerCase();
    textures.set(name, r.bytes(r.u32()));
  }
  return textures;
}

function readMaterials(r: Reader) {
  const materials: Kn5Material[] = [];
  for (let i = 0, count = r.count(18); i < count; i++) {
    const name = r.text();
    const shader = r.text();
    r.take(6);
    for (let j = 0, properties = r.count(44); j < properties; j++) {
      r.text();
      r.take(40);
    }
    let diffuse = "";
    for (let j = 0, mappings = r.count(12); j < mappings; j++) {
      const slot = r.text();
      r.u32();
      const texture = r.text();
      if (slot.toLowerCase() === "txdiffuse") diffuse = texture.toLowerCase();
    }
    materials.push({ name, shader, diffuse });
  }
  return materials;
}

function readVertices(r: Reader, stride: number) {
  const vertexCount = r.count(stride * 4);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uv = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i++) {
    for (let j = 0; j < 3; j++) positions[i * 3 + j] = r.f32();
    for (let j = 0; j < 3; j++) normals[i * 3 + j] = r.f32();
    for (let j = 0; j < 2; j++) uv[i * 2 + j] = r.f32();
    r.take((stride - 8) * 4);
  }
  return { positions, normals, uv, vertexCount };
}

function readMesh(r: Reader, kind: number, materialCount: number) {
  r.u8();
  let visible = r.u8() !== 0;
  r.u8();
  if (kind === 3) {
    for (let i = 0, bones = r.count(68); i < bones; i++) {
      r.text();
      r.take(64);
    }
  }
  const { positions, normals, uv, vertexCount } = readVertices(r, kind === 2 ? 11 : 19);
  const indexCount = r.count(2);
  if (indexCount % 3 !== 0) throw new Error("Invalid KN5 triangle indices");
  const indices = new Uint16Array(indexCount);
  for (let i = 0; i < indexCount; i++) {
    const index = r.u16();
    if (index >= vertexCount) throw new Error("Invalid KN5 vertex index");
    indices[i] = index;
  }
  const material = r.u32();
  if (material >= materialCount) throw new Error("Invalid KN5 material index");
  r.take(12);
  if (kind === 2) {
    r.take(16);
    visible = r.u8() !== 0 && visible;
  }
  return { mesh: { positions, normals, uv, indices, material }, visible };
}

function checkHierarchy(r: Reader, children: number, pending: number, nodes: Kn5Node[]) {
  if (
    children + pending > Math.floor(r.remaining / 13) ||
    nodes.length + pending + children > 100000 ||
    nodes[nodes.length - 1]!.path.length > 4096
  )
    throw new Error("Invalid KN5 hierarchy");
}

function readNodes(r: Reader, materials: Kn5Material[]) {
  const nodes: Kn5Node[] = [];
  const pending: { path: string; world: Matrix4; active: boolean }[] = [
    { path: "", world: new Matrix4(), active: true },
  ];
  while (pending.length) {
    const parent = pending.pop()!;
    const kind = r.u32();
    const name = r.text();
    const children = r.count(1);
    const active = r.u8() !== 0 && parent.active;
    const path = `${parent.path}/${name}`;
    let world = parent.world;
    let visible = true;
    let mesh: Kn5Mesh | undefined;
    if (kind === 1) {
      const values = Array.from({ length: 16 }, () => r.f32());
      world = parent.world.clone().multiply(new Matrix4().fromArray(values));
    } else if (kind === 2 || kind === 3) {
      ({ mesh, visible } = readMesh(r, kind, materials.length));
    } else {
      throw new Error("Invalid KN5 node type");
    }
    const node: Kn5Node = { name, path, world, active: active && visible };
    if (mesh) node.mesh = mesh;
    nodes.push(node);
    checkHierarchy(r, children, pending.length, nodes);
    for (let i = 0; i < children; i++) pending.push({ path, world, active: node.active });
  }
  if (r.remaining !== 0) throw new Error("Unexpected data after KN5 root");
  return nodes;
}

export function parseKn5(buffer: ArrayBuffer): Kn5File {
  const r = new Reader(buffer);
  const magic = r.bytes(6);
  if (String.fromCharCode(...magic) !== "sc6969") throw new Error("Invalid KN5 signature");
  const version = r.u32();
  if (version !== 5 && version !== 6) throw new Error("Unsupported KN5 version");
  if (version > 5) r.u32();
  const textures = readTextures(r);
  const materials = readMaterials(r);
  const nodes = readNodes(r, materials);
  return { textures, materials, nodes };
}
