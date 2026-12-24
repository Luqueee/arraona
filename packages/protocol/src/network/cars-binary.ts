import { CAPACITY, cars, type Motion, type Snapshot } from "./city-protocol";

// Each frame lists all visible sessions, but only changed fields. A fresh encoder
// starts with a full frame (sequence zero), including after reconnection.
const scales = [
  100, 100, 100, 10000, 10000, 10000, 10000, 100, 1000, 1, 1000, 10, 1000, 1000, 10, 1000, 1000, 10, 1000, 1000, 10,
  1000,
];
const META = 1 << scales.length;
const ALL = META * 2 - 1;
const utf8 = new TextEncoder();
const text = new TextDecoder("utf-8", { fatal: true });
type Encoded = { id: Uint8Array; model: string; mod: string | null; paint: string; values: Int32Array };

function update(state: Encoded, motion: Motion) {
  const [model, mod, paint, fields] = motion;
  let mask = 0;
  if (state.model !== model || state.mod !== mod || state.paint !== paint) {
    state.model = model;
    state.mod = mod;
    state.paint = paint;
    mask = META;
  }
  const norm = Math.sqrt(fields[3] ** 2 + fields[4] ** 2 + fields[5] ** 2 + fields[6] ** 2);
  for (let i = 0; i < scales.length; i++) {
    const value = Math.round((fields[i]! * scales[i]!) / (i >= 3 && i <= 6 ? norm : 1));
    if (value !== state.values[i]) {
      state.values[i] = value;
      mask |= 1 << i;
    }
  }
  return mask;
}

export class CarsEncoder {
  private sequence = 0;
  private previous = new Map<string, Encoded>();
  private readonly writer = new PacketWriter();

  encode(snapshot: Snapshot) {
    const next = new Map<string, Encoded>();
    const writer = this.writer;
    writer.offset = 0;
    writer.integer(this.sequence);
    this.sequence = (this.sequence + 1) >>> 0;
    writer.byte(snapshot.length);
    for (const [id, motion] of snapshot) {
      const prior = this.previous.get(id);
      const state = prior ?? {
        id: utf8.encode(id),
        model: motion[0],
        mod: motion[1],
        paint: motion[2],
        values: new Int32Array(scales.length),
      };
      const mask = update(state, motion) | (prior ? 0 : ALL);
      writer.string(state.id);
      writer.integer(mask);
      if (mask & META) writer.string(utf8.encode(JSON.stringify([state.model, state.mod, state.paint])));
      for (let i = 0; i < scales.length; i++) if (mask & (1 << i)) writer.integer(state.values[i]!);
      next.set(id, state);
    }
    this.previous = next;
    return writer.finish();
  }
}

class PacketWriter {
  offset = 0;
  private bytes = new Uint8Array(1024);
  private reserve(count: number) {
    if (this.offset + count <= this.bytes.length) return;
    const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.offset + count));
    grown.set(this.bytes);
    this.bytes = grown;
  }
  byte(n: number) {
    this.reserve(1);
    this.bytes[this.offset++] = n;
  }
  integer(n: number) {
    this.reserve(4);
    this.bytes[this.offset++] = n;
    this.bytes[this.offset++] = n >>> 8;
    this.bytes[this.offset++] = n >>> 16;
    this.bytes[this.offset++] = n >>> 24;
  }
  string(value: Uint8Array) {
    this.reserve(value.length + 2);
    this.bytes[this.offset++] = value.length;
    this.bytes[this.offset++] = value.length >>> 8;
    this.bytes.set(value, this.offset);
    this.offset += value.length;
  }
  finish() {
    return this.bytes.slice(0, this.offset);
  }
}

type Decoded = { meta: unknown[]; values: number[] };
class Reader {
  offset = 0;
  private readonly view: DataView;
  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  byte() {
    return this.view.getUint8(this.offset++);
  }
  integer() {
    const n = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return n;
  }
  string() {
    const length = this.byte() | (this.byte() << 8);
    const start = this.offset;
    this.offset += length;
    if (this.offset > this.bytes.length) throw new RangeError("Truncated string");
    return text.decode(this.bytes.subarray(start, this.offset));
  }
  metadata(mask: number, prior?: Decoded): unknown[] {
    const meta: unknown = mask & META ? JSON.parse(this.string()) : prior?.meta;
    if (!Array.isArray(meta) || meta.length !== 3) throw new Error("Invalid metadata");
    return meta;
  }
  car(prior?: Decoded): Decoded {
    const mask = this.integer();
    if (mask > ALL || (!prior && mask !== ALL)) throw new Error("Invalid delta");
    const meta = this.metadata(mask, prior);
    const values = prior?.values ?? new Array<number>(scales.length);
    for (let i = 0; i < scales.length; i++) if (mask & (1 << i)) values[i] = (this.integer() | 0) / scales[i]!;
    return { meta, values };
  }
}

function normalizeRotations(snapshot: Snapshot) {
  for (const [, motion] of snapshot) {
    const v = motion[3];
    const length = Math.hypot(v[3], v[4], v[5], v[6]);
    for (let i = 3; i <= 6; i++) v[i] = v[i]! / length;
  }
}

export class CarsDecoder {
  private sequence = 0;
  private previous = new Map<string, Decoded>();
  reset() {
    this.sequence = 0;
    this.previous.clear();
  }

  decode(raw: unknown): Snapshot | undefined {
    try {
      if (!(raw instanceof Uint8Array) || raw.byteLength > 100000) throw new Error("Invalid packet");
      const reader = new Reader(raw);
      if (reader.integer() !== this.sequence) throw new Error("Out of sequence");
      const count = reader.byte();
      if (count >= CAPACITY) throw new Error("Too many cars");
      const next = new Map<string, Decoded>();
      const result: unknown[] = [];
      for (let n = 0; n < count; n++) {
        const id = reader.string();
        if (next.has(id)) throw new Error("Duplicate car");
        const state = reader.car(this.previous.get(id));
        next.set(id, state);
        result.push([id, [...state.meta, state.values]]);
      }
      if (reader.offset !== raw.byteLength) throw new Error("Trailing bytes");
      // Zod returns independent tuples: later deltas cannot mutate interpolation history.
      const parsed = cars.parse(result);
      normalizeRotations(parsed);
      this.previous = next;
      this.sequence = (this.sequence + 1) >>> 0;
      return parsed;
    } catch {
      this.reset();
      return undefined;
    }
  }
}
