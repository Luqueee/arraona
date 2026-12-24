import type { Steps } from "@arraona/world";

/** Smaller regions, in square centimetres, are leftovers of the source polygons rather than ground of their own. */
const LEFTOVER = 1500;
/** So are gaps under buildings that are narrower than this on average, in centimetres. */
const HAIRLINE = 6;

/**
 * Faces of single cells joined into the regions they are cut from. The source polygons may disagree about a border by
 * a centimetre, so each region takes the class most of its outline claims, and every cell of it gets the same answer.
 */
export class Regions {
  borderCount = 0;
  /** Quadruples from, to, face on the left, face on the right. */
  borders = new Int32Array(1 << 18);
  private claims = new Int32Array(1 << 17);
  private lengths = new Float32Array(1 << 16);
  private count = 0;
  private parent: Int32Array;
  private area: Float64Array;
  private hint: Int32Array;
  private result = new Int32Array(0);

  constructor(capacity: number) {
    this.parent = new Int32Array(capacity);
    this.area = new Float64Array(capacity);
    this.hint = new Int32Array(capacity);
  }

  /** hint: class of the face when no border says otherwise, or -1. */
  addFace(area: number, hint: number): number {
    if (this.count === this.parent.length) {
      const parent = new Int32Array(this.count * 2);
      const areas = new Float64Array(this.count * 2);
      const hints = new Int32Array(this.count * 2);
      parent.set(this.parent);
      areas.set(this.area);
      hints.set(this.hint);
      this.parent = parent;
      this.area = areas;
      this.hint = hints;
    }
    this.parent[this.count] = this.count;
    this.area[this.count] = area;
    this.hint[this.count] = hint;
    return this.count++;
  }

  addBorder(
    from: number,
    to: number,
    left: number,
    right: number,
    leftClass: number,
    rightClass: number,
    length: number,
  ): void {
    const k = this.borderCount++;
    if (k === this.lengths.length) {
      const borders = new Int32Array(this.borders.length * 2);
      const claims = new Int32Array(this.claims.length * 2);
      const lengths = new Float32Array(this.lengths.length * 2);
      borders.set(this.borders);
      claims.set(this.claims);
      lengths.set(this.lengths);
      this.borders = borders;
      this.claims = claims;
      this.lengths = lengths;
    }
    this.borders[k * 4] = from;
    this.borders[k * 4 + 1] = to;
    this.borders[k * 4 + 2] = left;
    this.borders[k * 4 + 3] = right;
    this.claims[k * 2] = leftClass;
    this.claims[k * 2 + 1] = rightClass;
    this.lengths[k] = length;
  }

  join(a: number, b: number): void {
    const p = this.find(a);
    const q = this.find(b);
    if (p !== q) this.parent[Math.max(p, q)] = Math.min(p, q);
  }

  private find(face: number): number {
    const { parent } = this;
    while (parent[face] !== face) face = parent[face] = parent[parent[face]!]!;
    return face;
  }

  classOf(face: number): number {
    return this.result[face]!;
  }

  *classify(): Steps<void> {
    const { parent, area, hint, borders, claims, lengths, borderCount, count } = this;
    // Roots are the lowest face of their region, so one pass in order settles everything.
    for (let f = 0; f < count; f++) {
      const root = this.find(f);
      parent[f] = root;
      if (root === f) continue;
      area[root]! += area[f]!;
      if (hint[root]! < 0) hint[root] = hint[f]!;
    }
    yield;

    const claimed = new Int32Array(count).fill(-1);
    const outline = new Float32Array(count);
    const contested = new Uint8Array(count);
    for (let k = 0; k < borderCount; k++) {
      for (let side = 0; side < 2; side++) {
        const root = parent[borders[k * 4 + 2 + side]!]!;
        const cls = claims[k * 2 + side]!;
        outline[root]! += lengths[k]!;
        if (claimed[root]! < 0) claimed[root] = cls;
        else if (claimed[root] !== cls) contested[root] = 1;
      }
    }
    yield;
    // Hints only speak for regions without a border of their own; most regions are claimed by one class alone.
    const votes = new Map<number, number>();
    for (let k = 0; k < borderCount; k++) {
      for (let side = 0; side < 2; side++) {
        const root = parent[borders[k * 4 + 2 + side]!]!;
        if (!contested[root]) continue;
        const key = root * 4096 + claims[k * 2 + side]!;
        votes.set(key, (votes.get(key) ?? 0) + lengths[k]!);
      }
    }
    settle(votes, claimed);
    for (let f = 0; f < count; f++) if (claimed[f]! < 0) claimed[f] = Math.max(0, hint[f]!);
    yield;

    const leftover = new Uint8Array(count);
    for (let f = 0; f < count; f++) {
      if (parent[f] !== f || outline[f] === 0) continue;
      if (area[f]! < LEFTOVER || (claimed[f] === 0 && area[f]! * 2 < HAIRLINE * outline[f]!)) leftover[f] = 1;
    }
    // Leftovers may lie side by side; two rounds reach solid ground from either.
    for (let round = 0; round < 2; round++) {
      votes.clear();
      for (let k = 0; k < borderCount; k++) {
        const l = parent[borders[k * 4 + 2]!]!;
        const r = parent[borders[k * 4 + 3]!]!;
        if (leftover[l] === leftover[r]) continue;
        const key = leftover[l] ? l * 4096 + claimed[r]! : r * 4096 + claimed[l]!;
        votes.set(key, (votes.get(key) ?? 0) + lengths[k]!);
      }
      for (const root of settle(votes, claimed)) leftover[root] = 0;
      yield;
    }
    this.result = new Int32Array(count);
    for (let f = 0; f < count; f++) this.result[f] = claimed[parent[f]!]!;
  }
}

/** Gives each region its class with the most votes. Returns the regions it decided. */
function settle(votes: Map<number, number>, claimed: Int32Array): Iterable<number> {
  const best = new Map<number, number>();
  for (const [key, length] of votes) {
    const root = Math.floor(key / 4096);
    if (length <= (best.get(root) ?? 0)) continue;
    best.set(root, length);
    claimed[root] = key % 4096;
  }
  return best.keys();
}
