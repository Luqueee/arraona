import { BufferAttribute, BufferGeometry, Group, type Matrix4, type Mesh, Quaternion, Vector3 } from "three";
import { type Blow, crush, type Keep, Press, type Sheet, straighten } from "./dents";
import { groundHeight } from "../world/cells";
import { findIslands, findParts, type Island, type PartKind } from "./parts";
import { scatterGlass } from "./shards";

/** What a vertex belongs to, for the damage: `glass` cracks or shatters, `lamp` goes dark, `lens` covers a lamp and falls
 * out with it, `skin` is a painted panel, `under` lies behind one. */
export type Stuff = "skin" | "glass" | "lens" | "lamp" | "under" | "trim";

/** One drawn mesh of the car. */
export interface Layer {
  geometry: BufferGeometry;
  /** Null for a mesh that only bends, such as the shadow caster. */
  stuffOf: ((vertex: number) => Stuff) | null;
}

interface Bits {
  layer: number;
  /** Where its triangles start in the layer's index, and the vertices they name. */
  triangles: readonly number[];
  corners: Uint32Array;
  vertices: Uint32Array;
}

interface Zone {
  kind: "lamp" | "lens" | "windscreen" | "window";
  min: readonly number[];
  max: readonly number[];
  bits: Bits[];
}

interface Part {
  kind: PartKind;
  min: readonly number[];
  max: readonly number[];
  bits: Bits[];
}

/** What of a model can break. Worked out once per model. */
export interface Blueprint {
  keep: Keep;
  zones: Zone[];
  parts: Part[];
  under: (Uint8Array | null)[];
  skins: boolean[];
}

/** A knock in the car's frame. */
export interface Knock extends Omit<Blow, "depth"> {
  /** Change of speed it gave this car, m/s. */
  speed: number;
}

const ROOM = 4;
const SCRATCH = 0.004;
const G = 9.81;

function bitsOf(island: Pick<Island, "mesh" | "triangles">, index: ArrayLike<number>): Bits {
  const corners = new Uint32Array(island.triangles.length * 3);
  island.triangles.forEach((t, i) => {
    for (let k = 0; k < 3; k++) corners[i * 3 + k] = index[t + k]!;
  });
  return { layer: island.mesh, triangles: island.triangles, corners, vertices: Uint32Array.from(new Set(corners)) };
}

export function drawBlueprint(layers: readonly Layer[], keep: Keep, width: number, length: number): Blueprint {
  const skins: Island[] = [];
  const others: Island[] = [];
  const zones: Zone[] = [];
  const under = layers.map(({ geometry, stuffOf }, mesh) => {
    if (!stuffOf) return null;
    const position = geometry.attributes.position!.array as Float32Array;
    const index = geometry.index!.array;
    for (const island of findIslands({ position, index }, mesh)) {
      const stuff = stuffOf(island.vertex);
      if (stuff === "skin") skins.push(island);
      else others.push(island);
      if (stuff !== "glass" && stuff !== "lamp" && stuff !== "lens") continue;
      const { min, max } = island;
      const front = max[0] - min[0] > width * 0.5 && min[2] + max[2] < 0;
      zones.push({
        kind: stuff === "glass" ? (front ? "windscreen" : "window") : stuff,
        min,
        max,
        bits: [bitsOf(island, index)],
      });
    }
    const flags = new Uint8Array(position.length / 3);
    for (let v = 0; v < flags.length; v++) if (stuffOf(v) === "under") flags[v] = 1;
    return flags.includes(1) ? flags : null;
  });
  const parts = findParts(skins, others, width, length).map(({ kind, min, max, islands }) => ({
    kind,
    min,
    max,
    bits: islands.map((island) => bitsOf(island, layers[island.mesh]!.geometry.index!.array)),
  }));
  return {
    keep,
    zones,
    parts,
    under,
    skins: layers.map(({ stuffOf }, mesh) => stuffOf !== null && skins.some((skin) => skin.mesh === mesh)),
  };
}

/** Distance from a point to a box. */
function away({ x, y, z }: { x: number; y: number; z: number }, min: readonly number[], max: readonly number[]) {
  return Math.hypot(
    Math.max(min[0]! - x, 0, x - max[0]!),
    Math.max(min[1]! - y, 0, y - max[1]!),
    Math.max(min[2]! - z, 0, z - max[2]!),
  );
}

/** A piece on its way to the ground, or lying there. */
interface Fallen {
  mesh: Mesh;
  /** Its place in the blueprint. */
  part: number;
  centre: Vector3;
  at: Vector3;
  turn: Quaternion;
  velocity: Vector3;
  axis: Vector3;
  rate: number;
  /** Half its thinnest side, which ends up vertical, and which side that is. */
  thin: number;
  flat: Vector3;
  bounced: boolean;
  resting: boolean;
}

const offset = new Vector3();
const spin = new Quaternion();
const goal = new Quaternion();
const up = new Vector3();
const UP = new Vector3(0, 1, 0);

/** The damage of one car: bends its meshes, breaks its glass and lamps and sheds its loose parts. */
export class Bodywork {
  /** Pieces that have come off. Belongs in the scene, not in the car. */
  readonly fallen = new Group();
  readonly sheets: Sheet[];
  damaged = false;
  private press: Press;
  private skins: Sheet[];
  /** By zone: 1 cracked, 2 gone. By part: 1 loose, 2 gone. */
  private zoneState: number[] = [];
  private partState: number[] = [];
  private readonly pieces: Fallen[];
  private readonly blow: Blow = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, radius: 0, flatness: 1, depth: 0 };
  private readonly knocks: Knock[] = Array.from({ length: ROOM }, () => ({
    x: 0,
    y: 0,
    z: 0,
    dx: 0,
    dy: 0,
    dz: 0,
    radius: 0,
    flatness: 1,
    speed: 0,
  }));
  private waiting = 0;
  /** Next layer that the first knock in the queue has to bend. */
  private layer = 0;

  /**
   * @param layers changed in place; they get the attribute `aHurt`.
   * @param piece gives the mesh that draws a fallen part of a layer, over the geometry it gets.
   */
  constructor(
    private readonly layers: readonly BufferGeometry[],
    private blueprint: Blueprint,
    piece: (geometry: BufferGeometry, layer: number) => Mesh,
  ) {
    this.sheets = layers.map((geometry) => {
      const position = geometry.attributes.position!.array as Float32Array;
      const normal = geometry.attributes.normal!.array as Float32Array;
      const hurt = new Uint8Array((position.length / 3) * 4);
      geometry.setAttribute("aHurt", new BufferAttribute(hurt, 4, true));
      return {
        rest: position.slice(),
        restNormal: normal.slice(),
        position,
        normal,
        hurt,
        behind: null,
        from: Infinity,
        to: -1,
      };
    });
    this.pieces = blueprint.parts.flatMap(({ kind, bits }, part) => {
      if (kind === "bonnet") return [];
      return [...new Set(bits.map(({ layer }) => layer))].map((layer) => {
        const geometry = new BufferGeometry();
        geometry.attributes = layers[layer]!.attributes;
        geometry.setIndex(bits.filter((some) => some.layer === layer).flatMap(({ corners }) => [...corners]));
        const mesh = piece(geometry, layer);
        mesh.visible = false;
        this.fallen.add(mesh);
        return {
          mesh,
          part,
          centre: new Vector3(),
          flat: new Vector3(),
          thin: 0,
          rate: 0,
          bounced: false,
          resting: true,
          at: new Vector3(),
          turn: new Quaternion(),
          velocity: new Vector3(),
          axis: new Vector3(1, 0, 0),
        };
      });
    });
    [this.press, this.skins] = this.follow(blueprint);
  }

  private follow(blueprint: Blueprint): [Press, Sheet[]] {
    const { zones, parts, under, skins, keep } = blueprint;
    under.forEach((flags, i) => (this.sheets[i]!.behind = flags));
    this.zoneState = zones.map(() => 0);
    this.partState = parts.map(() => 0);
    for (const piece of this.pieces) {
      const { min, max } = parts[piece.part]!;
      const size = [0, 1, 2].map((k) => max[k]! - min[k]!);
      const thin = Math.min(...size);
      piece.thin = thin / 2;
      piece.flat.set(0, 0, 0).setComponent(size.indexOf(thin), 1);
      piece.centre.set(min[0]! + max[0]!, min[1]! + max[1]!, min[2]! + max[2]!).multiplyScalar(0.5);
    }
    return [new Press(keep), this.sheets.filter((_, i) => skins[i])];
  }

  /** Becomes another model with the same triangles, undamaged. The geometry keeps its other attributes. */
  adopt(blueprint: Blueprint, rest: readonly Float32Array[], restNormal: readonly Float32Array[]) {
    this.damaged = true;
    this.sheets.forEach((sheet, i) => {
      sheet.rest.set(rest[i]!);
      sheet.restNormal.set(restNormal[i]!);
    });
    this.repair();
    this.blueprint = blueprint;
    [this.press, this.skins] = this.follow(blueprint);
  }

  /** Notes a knock down; update() does the work. */
  knock(knock: Knock) {
    let slot = this.waiting;
    if (slot === ROOM) {
      // The queue only fills up while scraping along: the hardest ones count.
      slot = 1;
      for (let i = 2; i < ROOM; i++) if (this.knocks[i]!.speed < this.knocks[slot]!.speed) slot = i;
      if (this.knocks[slot]!.speed > knock.speed) return;
    } else this.waiting++;
    Object.assign(this.knocks[slot]!, knock);
    this.damaged = true;
  }

  /**
   * @param velocity of the car, which its fallen parts start with.
   * @param may whether there is time to bend metal in this frame. @returns whether it took it.
   */
  update(dt: number, pose: Matrix4, velocity: Vector3, may = true): boolean {
    if (!this.damaged) return false;
    const works = may && this.waiting > 0;
    if (works) this.work(pose, velocity);
    for (const piece of this.pieces) if (!piece.resting) this.fall(piece, dt);
    return works;
  }

  /** One mesh per frame: a hit takes a few milliseconds in all, too many for a single one. */
  private work(pose: Matrix4, velocity: Vector3) {
    const { press, blueprint, sheets, blow } = this;
    const knock = this.knocks[0]!;
    if (this.layer === 0) {
      Object.assign(blow, knock);
      blow.depth = Math.max(SCRATCH, crush(knock.speed));
      if (!press.aim(blow, this.skins)) {
        this.next();
        return;
      }
      this.breakThings(blueprint, knock, pose, velocity);
    }
    const sheet = sheets[this.layer]!;
    press.strike(sheet);
    this.send(this.layer);
    this.layer++;
    if (this.layer === sheets.length) this.next();
  }

  private next() {
    const done = this.knocks.shift()!;
    this.knocks.push(done);
    this.waiting--;
    this.layer = 0;
  }

  /** Hands what has changed in a sheet to the graphics card. */
  private send(layer: number) {
    const sheet = this.sheets[layer]!;
    if (sheet.from > sheet.to) return;
    const { position, normal, aHurt } = this.layers[layer]!.attributes;
    for (const attribute of [position!, normal!, aHurt!] as BufferAttribute[]) {
      attribute.addUpdateRange(sheet.from * attribute.itemSize, (sheet.to - sheet.from + 1) * attribute.itemSize);
      attribute.needsUpdate = true;
    }
    sheet.from = Infinity;
    sheet.to = -1;
  }

  private breakThings({ zones, parts }: Blueprint, knock: Knock, pose: Matrix4, velocity: Vector3) {
    const { speed, radius } = knock;
    const reach = Math.min(radius, 0.9) * 0.85 + 0.15;
    zones.forEach((zone, i) => {
      const state = this.zoneState[i]!;
      if (state === 2) return;
      const gap = away(knock, zone.min, zone.max);
      if (zone.kind === "windscreen") {
        const force = (speed - 5) / 9 - Math.max(0, gap - reach) * 0.25;
        if (force > 0) this.crack(zone, knock, Math.min(1, 0.3 + force));
        return;
      }
      const limit = zone.kind === "window" ? 5 : 2.5;
      if (speed < limit || gap > reach + (zone.kind === "window" ? speed * 0.05 : 0)) return;
      this.zoneState[i] = 2;
      for (const bits of zone.bits) {
        this.mark(bits, 255);
        if (zone.kind !== "lamp") this.take(bits, true);
      }
      // A lamp breaks together with the lens in front of it, where there is one.
      if (zone.kind !== "lens") scatterGlass(zone.min, zone.max, pose, velocity);
    });
    parts.forEach((part, i) => {
      const state = this.partState[i]!;
      const gap = away(knock, part.min, part.max);
      if (state === 2 || gap > reach + (part.kind === "bonnet" ? 0.5 : 0.1)) return;
      if (part.kind === "bonnet") {
        if (state === 0 && speed > 6.5 && knock.dz > 0.5) this.partState[i] = this.lift(part);
      } else if (part.kind === "mirror" ? speed > 3 : speed > (state ? 3 : 9)) {
        this.partState[i] = 2;
        this.shed(i, part, knock, pose, velocity);
      } else if (state === 0 && part.kind !== "mirror" && speed > 4.5) this.partState[i] = this.droop(part, knock.x);
    });
  }

  /** Writes how broken the glass or lamp is. */
  private mark({ layer, vertices }: Bits, amount: number) {
    const sheet = this.sheets[layer]!;
    for (const v of vertices) {
      sheet.hurt[v * 4 + 2] = Math.max(sheet.hurt[v * 4 + 2]!, amount);
      sheet.from = Math.min(sheet.from, v);
      sheet.to = Math.max(sheet.to, v);
    }
  }

  /** Laminated glass stays in its frame, most cracked where it is nearest to the blow. */
  private crack(zone: Zone, knock: Knock, force: number) {
    const x = Math.min(zone.max[0]!, Math.max(zone.min[0]!, knock.x));
    const z = Math.min(zone.max[2]!, Math.max(zone.min[2]!, knock.z));
    for (const { layer, vertices } of zone.bits) {
      const sheet = this.sheets[layer]!;
      for (const v of vertices) {
        const d = Math.hypot(sheet.rest[v * 3]! - x, sheet.rest[v * 3 + 2]! - z) / 0.45;
        const amount = 254 * force * (0.25 + 0.75 * Math.exp(-d * d));
        sheet.hurt[v * 4 + 2] = Math.max(sheet.hurt[v * 4 + 2]!, amount);
        sheet.from = Math.min(sheet.from, v);
        sheet.to = Math.max(sheet.to, v);
      }
    }
  }

  /** Takes triangles out of a mesh, or puts them back. */
  private take({ layer, triangles, corners }: Bits, out: boolean) {
    const index = this.layers[layer]!.index!;
    triangles.forEach((t, i) => {
      for (let k = 0; k < 3; k++) index.setX(t + k, out ? 0 : corners[i * 3 + k]!);
    });
    index.needsUpdate = true;
  }

  /** Turns a part about a hinge along x or z and leaves it there. @returns the state "loose". */
  private swing({ bits }: Part, x: number, y: number, z: number, alongX: boolean, angle: number) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const first = alongX ? 1 : 0;
    const second = alongX ? 2 : 1;
    const hinge = [x, y, z];
    const seen = new Set<number>();
    for (const { layer, vertices } of bits) {
      const sheet = this.sheets[layer]!;
      seen.clear();
      for (const v of vertices)
        for (const [array, about] of [
          [sheet.position, 1],
          [sheet.normal, 0],
        ] as const) {
          const a = array[v * 3 + first]! - hinge[first]! * about;
          const b = array[v * 3 + second]! - hinge[second]! * about;
          array[v * 3 + first] = a * cos - b * sin + hinge[first]! * about;
          array[v * 3 + second] = a * sin + b * cos + hinge[second]! * about;
          sheet.from = Math.min(sheet.from, v);
          sheet.to = Math.max(sheet.to, v);
        }
    }
    return 1;
  }

  /** The catch gives: the bonnet stands a hand's width open, low enough to see over it. */
  private lift(part: Part) {
    return this.swing(part, 0, part.max[1]!, part.max[2]!, true, 0.15);
  }

  /** One end of a bumper lets go and hangs. */
  private droop(part: Part, x: number) {
    const side = x < 0 ? 1 : -1;
    return this.swing(part, side * part.max[0]!, part.max[1]!, 0, false, side * 0.1);
  }

  private shed(number: number, part: Part, knock: Knock, pose: Matrix4, velocity: Vector3) {
    for (const bits of part.bits) this.take(bits, true);
    const push = Math.min(3, knock.speed * 0.25);
    const away = part.kind === "front_bumper" ? -1 : part.kind === "rear_bumper" ? 1 : 0;
    const out = part.kind === "mirror" ? Math.sign(part.min[0]!) : 0;
    for (const piece of this.pieces) {
      if (piece.part !== number) continue;
      piece.at.copy(piece.centre).applyMatrix4(pose);
      piece.turn.setFromRotationMatrix(pose);
      piece.velocity
        .set(out * push, 1, away * push)
        .applyQuaternion(piece.turn)
        .addScaledVector(velocity, 0.6);
      piece.axis
        .set(away || 0.6, 0, out)
        .normalize()
        .applyQuaternion(piece.turn);
      piece.rate = part.kind === "mirror" ? 9 : 2.4;
      piece.bounced = piece.resting = false;
      piece.mesh.visible = true;
    }
  }

  private fall(piece: Fallen, dt: number) {
    const { mesh, centre, at, turn, velocity, axis, thin, flat } = piece;
    const floor = groundHeight(at.x, at.z) + thin + 0.01;
    if (piece.bounced) {
      // Rolls over onto its flat side while it slides to a stop.
      velocity.multiplyScalar(Math.exp(-4 * dt));
      up.copy(flat).applyQuaternion(turn);
      if (up.y < 0) up.negate();
      goal.setFromUnitVectors(up, UP).multiply(turn);
      turn.slerp(goal, 1 - Math.exp(-9 * dt));
      at.y += (floor - at.y) * (1 - Math.exp(-12 * dt));
      if (up.y > 0.9999 && velocity.lengthSq() < 0.0004) piece.resting = true;
    } else {
      velocity.y -= G * dt;
      turn.premultiply(spin.setFromAxisAngle(axis, piece.rate * dt));
      if (at.y < floor + 0.1 && velocity.y < 0) {
        piece.bounced = true;
        velocity.y = 0;
      }
    }
    at.addScaledVector(velocity, dt);
    mesh.quaternion.copy(turn);
    mesh.position.copy(offset.copy(centre).applyQuaternion(turn)).negate().add(at);
  }

  /** Good as new. */
  repair() {
    const { blueprint, sheets } = this;
    if (!this.damaged) return;
    this.damaged = false;
    this.waiting = this.layer = 0;
    blueprint.zones.forEach((zone, i) => {
      if (this.zoneState[i] === 2) for (const bits of zone.bits) this.take(bits, false);
    });
    blueprint.parts.forEach((part, i) => {
      if (this.partState[i] === 2) for (const bits of part.bits) this.take(bits, false);
    });
    this.zoneState.fill(0);
    this.partState.fill(0);
    for (const piece of this.pieces) {
      piece.mesh.visible = false;
      piece.resting = true;
    }
    sheets.forEach((sheet, i) => {
      straighten(sheet);
      this.send(i);
    });
  }

  /** Whether the lamps whose middle passes the test are all out. */
  dark(isHere: (x: number, z: number) => boolean): boolean {
    const { zones } = this.blueprint;
    let any = false;
    for (let i = 0; i < zones.length; i++) {
      const { kind, min, max } = zones[i]!;
      if (kind !== "lamp" || !isHere((min[0]! + max[0]!) / 2, (min[2]! + max[2]!) / 2)) continue;
      if (this.zoneState[i] !== 2) return false;
      any = true;
    }
    return any;
  }

  dispose() {
    for (const { mesh } of this.pieces) mesh.geometry.dispose();
  }
}
