/**
 * Ear clipping for the small polygons left inside one grid cell. Earcut drops collinear vertices, which would leave
 * T-junctions next to finer cells; this keeps every vertex and prefers well-shaped ears.
 */
export class Triangulator {
  /** Triples of positions in the polygon given to `run`. */
  readonly out: number[] = [];
  private prev: number[] = [];
  private next: number[] = [];
  private quality: number[] = [];

  /** poly: vertex indices into x and n, counter-clockwise. */
  run(poly: readonly number[], x: Float64Array, n: Float64Array): void {
    const { out, prev, next, quality } = this;
    const size = poly.length;
    out.length = 0;
    if (size === 3) {
      out.push(0, 1, 2);
      return;
    }
    for (let i = 0; i < size; i++) {
      prev[i] = i === 0 ? size - 1 : i - 1;
      next[i] = i === size - 1 ? 0 : i + 1;
    }
    for (let i = 0; i < size; i++) quality[i] = this.ear(poly, x, n, i);
    let start = 0;
    for (let left = size; left > 3; left--) {
      let best = start;
      for (let i = next[start]!; i !== start; i = next[i]!) if (quality[i]! > quality[best]!) best = i;
      const p = prev[best]!;
      const q = next[best]!;
      // Every quality below zero means a self-touching remainder: drop the vertex without a triangle.
      if (quality[best]! > 0) out.push(p, best, q);
      next[p] = q;
      prev[q] = p;
      quality[p] = this.ear(poly, x, n, p);
      quality[q] = this.ear(poly, x, n, q);
      start = p;
    }
    if (this.ear(poly, x, n, start) > 0) out.push(prev[start]!, start, next[start]!);
  }

  private ear(poly: readonly number[], x: Float64Array, n: Float64Array, i: number): number {
    const { prev, next } = this;
    const a = poly[prev[i]!]!;
    const b = poly[i]!;
    const c = poly[next[i]!]!;
    const ax = x[a]!;
    const an = n[a]!;
    const bx = x[b]!;
    const bn = n[b]!;
    const cx = x[c]!;
    const cn = n[c]!;
    const area = (bx - ax) * (cn - an) - (bn - an) * (cx - ax);
    if (area < 1e-4) return -1;
    for (let k = next[next[i]!]!; k !== prev[i]; k = next[k]!) {
      const v = poly[k]!;
      // The bridge to a hole repeats its two vertices.
      if (v === a || v === b || v === c) continue;
      const px = x[v]!;
      const pn = n[v]!;
      if (
        (bx - ax) * (pn - an) - (bn - an) * (px - ax) >= 0 &&
        (cx - bx) * (pn - bn) - (cn - bn) * (px - bx) >= 0 &&
        (ax - cx) * (pn - cn) - (an - cn) * (px - cx) >= 0
      ) {
        return -1;
      }
    }
    return (
      area / ((bx - ax) ** 2 + (bn - an) ** 2 + (cx - bx) ** 2 + (cn - bn) ** 2 + (ax - cx) ** 2 + (an - cn) ** 2)
    );
  }
}

/** Joins a hole (clockwise) to the polygon around it with a two-way cut between the closest pair that sees each other. */
export function bridgeHole(outer: number[], hole: readonly number[], x: Float64Array, n: Float64Array): number[] {
  let best = Infinity;
  let bi = 0;
  let bj = 0;
  const blocked = (loop: readonly number[], p: number, q: number) => {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[j]!;
      const b = loop[i]!;
      if (a === p || a === q || b === p || b === q) continue;
      const side = (u: number, v: number, w: number) =>
        (x[v]! - x[u]!) * (n[w]! - n[u]!) - (n[v]! - n[u]!) * (x[w]! - x[u]!);
      if (side(p, q, a) * side(p, q, b) <= 0 && side(a, b, p) * side(a, b, q) <= 0) return true;
    }
    return false;
  };
  for (let i = 0; i < outer.length; i++) {
    for (let j = 0; j < hole.length; j++) {
      const p = outer[i]!;
      const q = hole[j]!;
      const d = (x[p]! - x[q]!) ** 2 + (n[p]! - n[q]!) ** 2;
      if (d >= best || blocked(outer, p, q) || blocked(hole, p, q)) continue;
      best = d;
      bi = i;
      bj = j;
    }
  }
  return [...outer.slice(0, bi + 1), ...hole.slice(bj), ...hole.slice(0, bj + 1), ...outer.slice(bi)];
}
