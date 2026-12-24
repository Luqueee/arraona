import type { Ring } from "../../../app/game/contracts";
import type { RoadFields } from "./field";
import { type Edge, turnAngle } from "./graph";

/** One metre of route along the mapped street axis, with the band the car may use there. */
interface Station {
  x: number;
  z: number;
  /** Unit direction of travel; its right-hand side is (-tz, tx). */
  tx: number;
  tz: number;
  edge: Edge;
  /** Metres to the closest junction where the route turns. */
  turn: number;
  /** Where to drive, metres to the right of the axis. */
  lane: number;
  /** Leftmost legal offset on two-way streets, -Infinity elsewhere. */
  divider: number;
}

export interface Line {
  /** One point per metre. */
  x: Float64Array;
  z: Float64Array;
  /** Signed curvature, 1/m, positive to the left. */
  curvature: Float64Array;
  closed: boolean;
  edges: Edge[];
}

/** Path to kerb or parked car. The contract asks for 1.2 m; the rest absorbs the raster and the resampling. */
const CLEARANCE = 1.38;
/** From the middle of a two-way street to the car's axis: half a car plus a hand. */
const KEEP_RIGHT = 1.05;
const NEAR_JUNCTION = 8;
/** Around a turn the line may use the whole junction. */
const TURN_ZONE = 13;
/** Relaxation runs on every 4th, every 2nd and finally every station: long bends settle on the coarse levels. */
const LEVELS = [4, 2, 1] as const;
const ITERATIONS = 2500;
/** Radius in metres from which a bend counts as relaxed. */
const GENTLE = 7;

export function stations(edges: Edge[], closed: boolean, fields: RoadFields): Station[] {
  const out: Station[] = [];
  const turns: number[] = [];
  let travelled = 0;
  edges.forEach((edge, k) => {
    const next = edges[k + 1] ?? (closed ? edges[0] : undefined);
    const { path } = edge;
    let carry = 0;
    const first = out.length;
    for (let i = 2; i < path.length; i += 2) {
      const [ax, az] = [path[i - 2]!, path[i - 1]!];
      const [dx, dz] = [path[i]! - ax, path[i + 1]! - az];
      const l = Math.hypot(dx, dz);
      for (; carry < l; carry += 1)
        out.push({
          x: ax + (dx * carry) / l,
          z: az + (dz * carry) / l,
          tx: dx / l,
          tz: dz / l,
          edge,
          turn: Infinity,
          lane: 0,
          divider: -Infinity,
        });
      carry -= l;
    }
    travelled += out.length - first;
    if (next && Math.abs(turnAngle(edge, next)) > 0.35) turns.push(travelled);
    place(out.slice(first), fields);
  });
  const n = out.length;
  out.forEach((s, i) => {
    for (const t of turns) {
      const d = Math.abs(i - t);
      s.turn = Math.min(s.turn, closed ? Math.min(d, n - d) : d);
    }
  });
  // Lanes shift gradually where one street runs into the next.
  const smooth = out.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let d = -8; d <= 8; d++) {
      const s = out[closed ? (i + d + n) % n : Math.min(n - 1, Math.max(0, i + d))]!;
      sum += s.lane;
      count++;
    }
    return sum / count;
  });
  out.forEach((s, i) => (s.lane = smooth[i]!));
  thread(out, fields);
  return out;
}

/** Offsets across the street that a line may take, in metres to the right of the axis. */
const OFFSETS = Array.from({ length: 121 }, (_, k) => (k - 60) / 10);

/**
 * Replaces each station's lane by the closest offset with room for the car that can be reached by steering gently from
 * its neighbours, so the line passes islands and parked cars on the right side from the start.
 */
function thread(axis: Station[], fields: RoadFields) {
  const m = OFFSETS.length;
  const n = axis.length;
  const from = new Int16Array(n * m);
  let cost = new Float64Array(m);
  for (let i = 0; i < n; i++) {
    const s = axis[i]!;
    const next = new Float64Array(m);
    // Offsets of two streets that meet at an angle are not comparable.
    const joint = i > 0 && s.tx * axis[i - 1]!.tx + s.tz * axis[i - 1]!.tz < 0.94;
    let cheapest = 0;
    for (let k = 1; k < m; k++) if (cost[k]! < cost[cheapest]!) cheapest = k;
    for (let k = 0; k < m; k++) {
      let best = joint ? cheapest : k;
      let least = cost[best]!;
      if (!joint)
        for (let d = -2; d <= 2; d++) {
          const j = k + d;
          if (j < 0 || j >= m) continue;
          const c = cost[j]! + Math.abs(d) * 0.15;
          if (c < least) {
            least = c;
            best = j;
          }
        }
      from[i * m + k] = best;
      const offset = OFFSETS[k]!;
      const lack = Math.max(0, CLEARANCE + 0.05 - fields.free.at(s.x - s.tz * offset, s.z + s.tx * offset));
      const wrongSide = s.turn > TURN_ZONE ? Math.max(0, s.divider - offset) : 0;
      next[k] = least + 0.05 * (offset - s.lane) ** 2 + 6 * lack + 3 * wrongSide;
    }
    cost = next;
  }
  let k = cost.indexOf(Math.min(...cost));
  for (let i = n - 1; i >= 0; i--) {
    const s = axis[i]!;
    s.lane = OFFSETS[k]!;
    // Where an obstacle leaves no room on the right half, passing it comes first.
    s.divider = Math.min(s.divider, s.lane);
    k = from[i * m + k]!;
  }
}

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;

/** Measures the usable width along one edge and picks the lane. */
function place(run: Station[], fields: RoadFields) {
  if (!run.length) return;
  const spans = run.map((s) => {
    // The mapped axis may graze a parked car: measure from the closest free spot.
    let shift = 0;
    for (let d = 0; d <= 2.5; d += 0.25) {
      const side = [d, -d].find((o) => fields.free.at(s.x - s.tz * o, s.z + s.tx * o) > 0.8);
      if (side !== undefined) {
        shift = side;
        break;
      }
    }
    const [x, z] = [s.x - s.tz * shift, s.z + s.tx * shift];
    return {
      right: shift + fields.free.reach(x, z, -s.tz, s.tx, 9),
      left: fields.free.reach(x, z, s.tz, -s.tx, 9) - shift,
    };
  });
  const inner = spans.filter((_, i) => i >= NEAR_JUNCTION && i < run.length - NEAR_JUNCTION);
  const clean = inner.length > 3 ? inner : spans;
  const right = median(clean.map((s) => s.right));
  const left = median(clean.map((s) => s.left));
  run.forEach((s, i) => {
    // The tighter part of the surroundings: loading bays and driveways are not part of the lane.
    const near = spans.slice(Math.max(0, i - 10), i + 11);
    const pick = (values: number[], usual: number) => {
      const m = values.sort((a, b) => a - b)[Math.floor(values.length * 0.3)]!;
      return Math.abs(m - usual) < 1.6 ? m : usual;
    };
    const r = pick(
      near.map((v) => v.right),
      right,
    );
    const l = pick(
      near.map((v) => v.left),
      left,
    );
    const middle = (r - l) / 2;
    const half = (r + l) / 2;
    if (s.edge.way.oneway) {
      s.lane = middle;
      return;
    }
    s.lane = middle + Math.max(half / 2, Math.min(KEEP_RIGHT, half - CLEARANCE));
    s.divider = middle + Math.min(KEEP_RIGHT, Math.max(0, half - CLEARANCE - 0.1));
  });
}

/**
 * The line of least bending that stays off the kerbs, keeps right on two-way streets and tends to its lane on straights.
 */
export function drivingLine(edges: Edge[], closed: boolean, fields: RoadFields): Line {
  const axis = stations(edges, closed, fields);
  const n = axis.length;
  const x = Float64Array.from(axis, (s) => s.x - s.tz * s.lane);
  const z = Float64Array.from(axis, (s) => s.z + s.tx * s.lane);
  const homeX = x.slice();
  const homeZ = z.slice();
  const slide = 0.15;
  for (const pitch of LEVELS) {
    const count = closed ? Math.round(n / pitch) : Math.round((n - 1) / pitch) + 1;
    const pick = Int32Array.from({ length: count }, (_, k) =>
      Math.round((k * (closed ? n : n - 1)) / (closed ? count : count - 1)),
    );
    const at = (k: number) => pick[closed ? (k + count) % count : Math.min(count - 1, Math.max(0, k))]!;
    const bendX = new Float64Array(n);
    const bendZ = new Float64Array(n);
    for (let step = 0; step < ITERATIONS; step++) {
      // The last steps let the clearance win over the bending.
      const push = pitch === 1 && step > ITERATIONS - 300 ? 0.01 : 0.07;
      for (let k = 0; k < count; k++) {
        const i = pick[k]!;
        // The free ends of an open line do not bend.
        if (at(k - 1) === i || at(k + 1) === i) continue;
        const bx = x[at(k - 1)]! - 2 * x[i]! + x[at(k + 1)]!;
        const bz = z[at(k - 1)]! - 2 * z[i]! + z[at(k + 1)]!;
        // Tight spots weigh more, which spreads a corner over the room there is instead of pinching it at the apex.
        const tight = (Math.hypot(bx, bz) / (pitch * pitch)) * GENTLE;
        const weight = Math.min(1, 0.1 + tight * tight);
        bendX[i] = bx * weight;
        bendZ[i] = bz * weight;
      }
      for (let k = 0; k < count; k++) {
        const i = pick[k]!;
        const s = axis[i]!;
        const a = at(k - 1);
        const b = at(k + 1);
        const home = (s.turn < TURN_ZONE + 8 ? 0.00001 : 0.001) * pitch ** 4;
        const [chordX, chordZ] = [x[b]! - x[a]!, z[b]! - z[a]!];
        const chord = Math.hypot(chordX, chordZ) || 1;
        const [ux, uz] = [chordX / chord, chordZ / chord];
        // Points crowd where the line cuts a corner, and crowded points understate its curvature: even them out.
        const even =
          (a === i || b === i ? 0 : slide) * ((x[a]! - 2 * x[i]! + x[b]!) * ux + (z[a]! - 2 * z[i]! + z[b]!) * uz);
        const aside = home * ((homeX[i]! - x[i]!) * -uz + (homeZ[i]! - z[i]!) * ux);
        let px = x[i]! - push * (bendX[a]! - 2 * bendX[i]! + bendX[b]!) + even * ux - aside * uz;
        let pz = z[i]! - push * (bendZ[a]! - 2 * bendZ[i]! + bendZ[b]!) + even * uz + aside * ux;
        if (s.divider > -Infinity && s.turn > TURN_ZONE) {
          const offset = (px - s.x) * -s.tz + (pz - s.z) * s.tx;
          if (offset < s.divider) {
            px -= s.tz * (s.divider - offset);
            pz += s.tx * (s.divider - offset);
          }
        }
        const gap = fields.free.at(px, pz);
        if (gap < CLEARANCE) {
          const gx = fields.free.at(px + 0.2, pz) - fields.free.at(px - 0.2, pz);
          const gz = fields.free.at(px, pz + 0.2) - fields.free.at(px, pz - 0.2);
          const l = Math.hypot(gx, gz);
          if (l > 0.05) {
            const shift = Math.min(0.3, (CLEARANCE - gap) * 0.5) / l;
            px += gx * shift;
            pz += gz * shift;
          }
        }
        x[i] = px;
        z[i] = pz;
      }
    }
    for (let k = 0; k < (closed ? count : count - 1); k++) {
      const a = pick[k]!;
      const b = at(k + 1);
      const gap = (b - a + n) % n;
      for (let d = 1; d < gap; d++) {
        const i = (a + d) % n;
        x[i] = x[a]! + ((x[b]! - x[a]!) * d) / gap;
        z[i] = z[a]! + ((z[b]! - z[a]!) * d) / gap;
      }
    }
  }
  return measure(x, z, closed, edges);
}

/** Resamples to one point per metre and derives curvature over a car length. */
function measure(px: Float64Array, pz: Float64Array, closed: boolean, edges: Edge[]): Line {
  const n = px.length;
  const s = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++) {
    const j = i === n ? (closed ? 0 : n - 1) : i;
    s[i] = s[i - 1]! + Math.hypot(px[j]! - px[i - 1]!, pz[j]! - pz[i - 1]!);
  }
  const total = s[n]!;
  const count = closed ? Math.round(total) : Math.floor(total) + 1;
  const pitch = closed ? total / count : total / (count - 1);
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  let k = 0;
  for (let i = 0; i < count; i++) {
    const d = i * pitch;
    while (k < n - 1 && s[k + 1]! <= d) k++;
    const j = closed ? (k + 1) % n : Math.min(n - 1, k + 1);
    const t = s[k + 1]! > s[k]! ? (d - s[k]!) / (s[k + 1]! - s[k]!) : 0;
    x[i] = px[k]! + (px[j]! - px[k]!) * t;
    z[i] = pz[k]! + (pz[j]! - pz[k]!) * t;
  }
  const at = (i: number) => (closed ? (i + count) % count : Math.min(count - 1, Math.max(0, i)));
  const curvature = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    if (!closed && (i < 2 || i > count - 3)) continue;
    const [a, b] = [at(i - 2), at(i + 2)];
    const [ux, uz, vx, vz] = [x[i]! - x[a]!, z[i]! - z[a]!, x[b]! - x[i]!, z[b]! - z[i]!];
    const [wx, wz] = [x[b]! - x[a]!, z[b]! - z[a]!];
    curvature[i] = (2 * (uz * vx - ux * vz)) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) * Math.hypot(wx, wz) || 1);
  }
  return { x, z, curvature, closed, edges };
}

export interface Corner {
  /** Point indices where it begins and ends. */
  from: number;
  to: number;
  /** Radians, positive to the left. */
  angle: number;
  /** Tightest radius, metres. */
  radius: number;
}

export function corners(line: Line): Corner[] {
  const n = line.x.length;
  const out: Corner[] = [];
  const bent = (i: number) => Math.abs(line.curvature[i]!) > 1 / 60;
  let start = 0;
  if (line.closed) while (start < n && bent(start)) start++;
  for (let k = 0; k < n;) {
    const i = (start + k) % n;
    if (!bent(i)) {
      k++;
      continue;
    }
    const sign = Math.sign(line.curvature[i]!);
    let angle = 0;
    let radius = Infinity;
    let length = 0;
    while (k + length < n && bent((i + length) % n) && Math.sign(line.curvature[(i + length) % n]!) === sign) {
      const c = line.curvature[(i + length) % n]!;
      angle += c;
      radius = Math.min(radius, 1 / Math.abs(c));
      length++;
    }
    if (Math.abs(angle) > 0.5) out.push({ from: i, to: (i + length - 1) % n, angle, radius });
    k += length;
  }
  return out;
}

const LATERAL = 7.5;
const THROTTLE = 3;
const BRAKES = 8;
const TOP_SPEED = 110 / 3.6;

/** Seconds from a standing start to the end of `laps` laps. `runUp` straight metres precede the line. */
export function driveTime(line: Line, laps: number, runUp: number): number {
  const n = line.x.length;
  const limit: number[] = new Array(runUp).fill(TOP_SPEED);
  const gap: number[] = new Array(runUp).fill(1);
  const steps = line.closed ? n * laps : n - 1;
  for (let k = 0; k <= steps; k++) {
    const i = k % n;
    const j = (k + 1) % n;
    limit.push(Math.min(TOP_SPEED, Math.sqrt(LATERAL / Math.max(1e-6, Math.abs(line.curvature[i]!)))));
    gap.push(Math.hypot(line.x[j]! - line.x[i]!, line.z[j]! - line.z[i]!));
  }
  limit[0] = 0;
  for (let i = 1; i < limit.length; i++)
    limit[i] = Math.min(limit[i]!, Math.sqrt(limit[i - 1]! ** 2 + 2 * THROTTLE * gap[i - 1]!));
  for (let i = limit.length - 2; i > 0; i--)
    limit[i] = Math.min(limit[i]!, Math.sqrt(limit[i + 1]! ** 2 + 2 * BRAKES * gap[i]!));
  let time = 0;
  for (let i = 1; i < limit.length; i++) time += (2 * gap[i - 1]!) / (limit[i]! + limit[i - 1]!);
  return time;
}

/** The stretch between two points; a closed line stays closed and starts at `first`. */
export function slice(line: Line, first: number, last: number): Line {
  const n = line.x.length;
  const cut = (v: Float64Array) =>
    line.closed ? Float64Array.from({ length: n }, (_, i) => v[(first + i) % n]!) : v.slice(first, last + 1);
  return { ...line, x: cut(line.x), z: cut(line.z), curvature: cut(line.curvature) };
}

export function toRing(line: Line, spacing: number): Ring {
  const n = line.x.length;
  const pieces = Math.round((line.closed ? n : n - 1) / spacing);
  const out: Ring = [];
  for (let k = 0; k < (line.closed ? pieces : pieces + 1); k++) {
    const i = Math.min(n - 1, Math.round((k * (line.closed ? n : n - 1)) / pieces));
    out.push(Math.round(line.x[i]! * 100) / 100, Math.round(line.z[i]! * 100) / 100);
  }
  return out;
}
