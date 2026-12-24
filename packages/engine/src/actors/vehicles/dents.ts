/** Everything here is in the car's frame: metres, -z ahead, the origin on the ground midway between the axles. */

/** What a dent must not reach: the wheels and the space around the people. */
export interface Keep {
  wheels: readonly { x: number; y: number; z: number }[];
  wheelRadius: number;
  halfWheel: number;
  cabin: { min: readonly [number, number, number]; max: readonly [number, number, number] };
}

/** Vertex data of one mesh, bent in place. Vertices that share a point always move together. */
export interface Sheet {
  rest: Float32Array;
  restNormal: Float32Array;
  position: Float32Array;
  normal: Float32Array;
  /** Four bytes per vertex: bare metal, folds, broken glass or lamp, unused. */
  hurt: Uint8Array;
  /** 1 for what lies under the skin, such as door cards. null when nothing does. */
  behind: Uint8Array | null;
  /** First and last vertex moved since the caller last cleared them; none when from > to. */
  from: number;
  to: number;
}

export interface Blow {
  x: number;
  y: number;
  z: number;
  /** Unit vector into the car. */
  dx: number;
  dy: number;
  dz: number;
  /** Half the width of what hits, metres. */
  radius: number;
  /** Half its width over half its height: another car is low, a wall or a post is taller than any car. */
  flatness: number;
  /** How far it goes in, metres. */
  depth: number;
}

/** Gap that stays between bent metal and a tyre. */
const TYRE_GAP = 0.035;
/** Metal that has come this far from its place is pressed solid, metres. */
const FULLY_CRUSHED = 0.62;
/** What lies under the skin goes this much further, or its coarser mesh would come through, metres. */
const UNDER = 0.075;
/** How strongly metal is held back beside something it must not reach, as opposed to in front of it. */
const SLACK = 3;
const PROBES = 5;
/** What sticks out this much further than the first panel in the way is still hit, metres. */
const AHEAD = 0.4;

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function cell(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}

/** Value noise from -1 to 1. */
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  let u = x - i;
  let v = y - j;
  let w = z - k;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  w = w * w * (3 - 2 * w);
  const row = (b: number, c: number) => {
    const near = cell(i, j + b, k + c);
    return near + (cell(i + 1, j + b, k + c) - near) * u;
  };
  const low = row(0, 0) + (row(1, 0) - row(0, 0)) * v;
  const high = row(0, 1) + (row(1, 1) - row(0, 1)) * v;
  return low + (high - low) * w;
}

/** Bends the sheets of a car. Metal is pressed together along the blow and never overtakes what lies behind it. */
export class Press {
  private readonly blow: Blow = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, radius: 1, flatness: 1, depth: 0 };
  /** Length of the folded zone and width of its edge. */
  private zone = 1;
  private edge = 1;
  /** Along the blow, from the point of contact to the first metal. */
  private start = 0;
  /** Set by reach(): along the blow and away from its axis. */
  private along = 0;
  private aside = 0;

  constructor(private readonly keep: Keep) {}

  /** @param skins the outer panels, which say where the car begins. @returns whether anything was hit. */
  aim(blow: Blow, skins: readonly Sheet[]): boolean {
    // Two cars that come apart pull at each other: that leaves no mark.
    if (blow.x * blow.dx + blow.z * blow.dz > 0.3) return false;
    Object.assign(this.blow, blow);
    this.zone = 0.15 + 3.2 * blow.depth;
    this.edge = 0.16 + 1.1 * blow.depth;
    this.start = 0;
    let first = Infinity;
    const wide = Math.max(blow.radius, 0.12);
    for (const { rest } of skins)
      for (let i = 0; i < rest.length; i += 3) {
        this.locate(rest[i]!, rest[i + 1]!, rest[i + 2]!);
        if (this.aside < wide && this.along < first && this.along > -1) first = this.along;
      }
    // The collider is a plain box, so the metal may begin somewhat behind it, but not on the far side of the car.
    if (first > 0.9) return false;
    this.start = first;
    return true;
  }

  private locate(x: number, y: number, z: number) {
    const { blow } = this;
    const qx = x - blow.x;
    const qy = y - blow.y;
    const qz = z - blow.z;
    const t = qx * blow.dx + qy * blow.dy + qz * blow.dz;
    this.along = t - this.start;
    this.aside = Math.hypot(qx - t * blow.dx, (qy - t * blow.dy) * blow.flatness, qz - t * blow.dz);
  }

  /** How far a point would go if nothing held it back. */
  private push(x: number, y: number, z: number): number {
    this.locate(x, y, z);
    const { along, aside, zone, edge } = this;
    const { depth, radius, dx, dy, dz } = this.blow;
    if (along >= zone || along < -AHEAD || aside >= radius + edge) return 0;
    const share = 1 - smooth(radius * 0.6, radius + edge, aside);
    const base = depth * share * (1 - Math.max(along, -0.1) / zone);
    // The folds run along the blow, so that the layers of a door or a bonnet stay in order.
    const t = x * dx + y * dy + z * dz;
    const u = x - t * dx;
    const v = y - t * dy;
    const w = z - t * dz;
    return base * (1 + 0.3 * noise(u * 6.5, v * 6.5, w * 6.5) + 0.09 * noise(u * 19, v * 19, w * 19));
  }

  /** Limits a push so that the point stays clear of `keep`. */
  private allow(x: number, y: number, z: number, wanted: number): number {
    const { dx, dy, dz } = this.blow;
    const { wheels, wheelRadius, halfWheel, cabin } = this.keep;
    let room = Infinity;
    for (let part = 0; part <= wheels.length; part++) {
      const wheel = wheels[part];
      for (let probe = 0; probe <= PROBES; probe++) {
        const s = (wanted * probe) / PROBES;
        const px = x + dx * s;
        const py = y + dy * s;
        const pz = z + dz * s;
        let gap: number;
        if (wheel) {
          const across = Math.abs(px - wheel.x) - halfWheel - TYRE_GAP;
          const around = Math.hypot(py - wheel.y, pz - wheel.z) - wheelRadius - TYRE_GAP;
          gap = Math.min(0, Math.max(across, around)) + Math.hypot(Math.max(0, across), Math.max(0, around));
        } else {
          const gx = Math.max(cabin.min[0] - px, px - cabin.max[0]);
          const gy = Math.max(cabin.min[1] - py, py - cabin.max[1]);
          const gz = Math.max(cabin.min[2] - pz, pz - cabin.max[2]);
          gap = Math.min(0, Math.max(gx, gy, gz)) + Math.hypot(Math.max(0, gx), Math.max(0, gy), Math.max(0, gz));
        }
        // A step never closes the gap by more than its own length.
        if (probe === 0 && gap >= wanted) break;
        room = Math.min(room, Math.max(0, s + SLACK * gap));
      }
    }
    if (room === Infinity) return wanted;
    // Short of all of it, or the layers would end up in one plane.
    room *= 0.85;
    return room <= 0 ? 0 : room * (1 - Math.exp(-wanted / room));
  }

  /** Presses the last aimed blow into a sheet. */
  strike(sheet: Sheet) {
    const { rest, position, normal, hurt, behind } = sheet;
    const { dx, dy, dz, depth, radius } = this.blow;
    const e = 0.004;
    for (let i = 0, v = 0; i < position.length; i += 3, v++) {
      const x = position[i]!;
      const y = position[i + 1]!;
      const z = position[i + 2]!;
      const wanted = this.push(x, y, z);
      if (wanted < 0.0004) continue;
      const { along, aside } = this;
      const before = Math.hypot(x - rest[i]!, y - rest[i + 1]!, z - rest[i + 2]!);
      let moved = this.allow(x, y, z, wanted * Math.max(0, 1 - before / FULLY_CRUSHED));
      if (behind?.[v]) moved += UNDER * clamp(moved * 20);
      const share = moved / wanted / e;
      const gx = (this.push(x + e, y, z) - wanted) * share;
      const gy = (this.push(x, y + e, z) - wanted) * share;
      const gz = (this.push(x, y, z + e) - wanted) * share;
      position[i] = x + dx * moved;
      position[i + 1] = y + dy * moved;
      position[i + 2] = z + dz * moved;
      const nx = normal[i]!;
      const ny = normal[i + 1]!;
      const nz = normal[i + 2]!;
      const tilt = (nx * dx + ny * dy + nz * dz) / Math.max(0.3, 1 + gx * dx + gy * dy + gz * dz);
      const ax = nx - gx * tilt;
      const ay = ny - gy * tilt;
      const az = nz - gz * tilt;
      const length = Math.hypot(ax, ay, az) || 1;
      normal[i] = ax / length;
      normal[i + 1] = ay / length;
      normal[i + 2] = az / length;

      const bare = (1 - smooth(radius * 0.8, radius + 0.1, aside)) * (1 - smooth(0.01, 0.05 + 0.35 * depth, along));
      hurt[v * 4] = Math.max(hurt[v * 4]!, 255 * bare);
      hurt[v * 4 + 1] = Math.max(hurt[v * 4 + 1]!, 255 * clamp(moved / 0.12));
      if (v < sheet.from) sheet.from = v;
      if (v > sheet.to) sheet.to = v;
    }
  }
}

/** Puts a sheet back as it left the factory. */
export function straighten(sheet: Sheet) {
  sheet.position.set(sheet.rest);
  sheet.normal.set(sheet.restNormal);
  sheet.hurt.fill(0);
  sheet.from = 0;
  sheet.to = sheet.rest.length / 3 - 1;
}

/** How far metal gives way for a change of speed of `v` m/s. */
export const crush = (v: number) => Math.min(0.5, Math.max(0, v - 0.8) * 0.034);
