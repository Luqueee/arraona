import type { CellId, Fence } from "@arraona/shared";
import { meshHeight, type GroundMesh } from "./geometry/mesh";
import type { Layer } from "./layer";
import type { Part } from "./geometry/surfaces";
import { PartWriter, type Point } from "./geometry/part-writer";

// The access lies west of OSM cycleway 1359911238 and north of footway 1272597568.
// Cell -1_0: camera 41.5506197, 2.0980477 = (278.83, -276.73).
const CELL: CellId = "-1_0";
const START = [262, -271] as const;
const END = [231, -281] as const;
const LENGTH = Math.hypot(END[0] - START[0], END[1] - START[1]);
const TX = (END[0] - START[0]) / LENGTH;
const TZ = (END[1] - START[1]) / LENGTH;
// Towards the inside of the park, perpendicular to the retaining wall.
const NX = -TZ;
const NZ = TX;
const WIDTH = 4.2;

/** Retaining wall and ramp handrail also stop vehicles. */
export function parkAccessFences(id: CellId): Fence[] {
  if (id !== CELL) return [];
  return [
    { kind: "wall", path: [...START, ...END], height: 4 },
    {
      kind: "rail",
      path: [START[0] + NX * WIDTH, START[1] + NZ * WIDTH, END[0] + NX * WIDTH, END[1] + NZ * WIDTH],
      height: 1.05,
    },
    // Low lakeside service buildings, set back from the forecourt.
    { kind: "wall", path: [235, -300, 239, -300, 239, -284, 235, -284, 235, -300], height: 2.5 },
  ];
}

/** Small terrain-conforming pieces, so the plaza and ramp meet the mapped ground. */
export function parkAccessParts(mesh: GroundMesh, east: number, north: number): { layer: Layer; part: Part }[] {
  if (east !== -1000 || north !== 0) return [];
  const plaza = new PartWriter(),
    ramp = new PartWriter(),
    wall = new PartWriter(),
    steel = new PartWriter(),
    white = new PartWriter(),
    blue = new PartWriter(),
    planting = new PartWriter(),
    paving = new PartWriter();
  const ground = (x: number, z: number) => meshHeight(mesh, x, -z);
  const at = (along: number, across: number, up = 0): Point => {
    const x = START[0] + TX * along + NX * across;
    const z = START[1] + TZ * along + NZ * across;
    return [x, ground(x, z) + up, z];
  };
  // Square tiles and pale transverse bands across the little forecourt.
  // Follow the ramp edge inland and leave the kerb strip clear along the avenue.
  const rows = 33;
  const column: Point[] = [];
  for (let x = 240; x <= 271; x++) {
    const edge = x >= 263 ? -269 : START[1] + ((x - START[0]) * TZ) / TX + WIDTH / TX;
    let left: Point | undefined;
    for (let i = 0; i <= rows; i++) {
      const z = -302 + ((edge + 302) * i) / rows;
      const corner: Point = [x, ground(x, z) + 0.025, z];
      const next = column[i];
      if (left && next) {
        const previous = column[i - 1]!;
        plaza.quad(left, next, corner, previous, [x - 1, left[2], x - 1, next[2], x, z, x, previous[2]]);
      }
      left = next;
      column[i] = corner;
    }
  }
  // Continue the paving to the recessed lakeside frontage, covering the exposed
  // terrain between the forecourt and the buildings without reaching the road.
  for (let x = 236; x < 240; x++) {
    for (let z = -302; z < -284; z++) {
      const p = (px: number, pz: number): Point => [px, ground(px, pz) + 0.03, pz];
      paving.quad(p(x, z), p(x, z + 1), p(x + 1, z + 1), p(x + 1, z), [x, z, x, z + 1, x + 1, z + 1, x + 1, z]);
    }
  }

  // The park entrance has a low white lakefront building with dark blue doors.
  // Keep the roof level while burying the bottom in the sloping terrain.
  const base = ground(237, -292);
  const point = (x: number, z: number, y: number): Point => [x, base + y, z];
  const face = (writer: PartWriter, a: Point, b: Point, c: Point, d: Point, width: number, height: number) =>
    writer.quad(a, b, c, d, [0, 0, width, 0, width, height, 0, height]);
  for (const [a, b, door] of [
    [-300, -298.5, false],
    [-298.5, -296.3, true],
    [-296.3, -293.5, false],
    [-293.5, -291.3, true],
    [-291.3, -288.3, false],
    [-288.3, -286.2, true],
    [-286.2, -284, false],
  ] as const) {
    face(
      door ? blue : white,
      point(239, b, -1),
      point(239, a, -1),
      point(239, a, 2.35),
      point(239, b, 2.35),
      b - a,
      3.35,
    );
  }
  face(white, point(235, -300, -1), point(235, -284, -1), point(235, -284, 2.35), point(235, -300, 2.35), 16, 3.35);
  face(white, point(235, -300, -1), point(239, -300, -1), point(239, -300, 2.35), point(235, -300, 2.35), 4, 3.35);
  face(white, point(239, -284, -1), point(235, -284, -1), point(235, -284, 2.35), point(239, -284, 2.35), 4, 3.35);
  face(white, point(235, -300, 2.35), point(235, -284, 2.35), point(239, -284, 2.35), point(239, -300, 2.35), 16, 4);
  // A planted strip on the flat roof ties the structure into the park above.
  face(
    planting,
    point(235.3, -299.6, 2.37),
    point(235.3, -284.4, 2.37),
    point(237.5, -284.4, 2.37),
    point(237.5, -299.6, 2.37),
    15.2,
    2.2,
  );
  const steps = Math.ceil(LENGTH);
  for (let i = 0; i < steps; i++) {
    const a = (LENGTH * i) / steps,
      b = (LENGTH * (i + 1)) / steps;
    for (let j = 0; j < 5; j++) {
      const l = (WIDTH * j) / 5,
        r = (WIDTH * (j + 1)) / 5;
      ramp.quad(at(a, l, 0.04), at(a, r, 0.04), at(b, r, 0.04), at(b, l, 0.04), [a, l, a, r, b, r, b, l]);
    }
    // Both sides of the irregular stone retaining wall, with a buried foot.
    wall.quad(at(a, 0, -0.3), at(b, 0, -0.3), at(b, 0, 4), at(a, 0, 4), [a, 0, b, 0, b, 4.3, a, 4.3]);
    wall.quad(at(b, -0.2, -0.3), at(a, -0.2, -0.3), at(a, -0.2, 4), at(b, -0.2, 4), [b, 0, a, 0, a, 4.3, b, 4.3]);
    wall.quad(at(a, -0.2, 4), at(a, 0, 4), at(b, 0, 4), at(b, -0.2, 4), [a, 0, a, 0.2, b, 0.2, b, 0]);
  }
  // Exposed masonry ends, seen from the pedestrian crossing and from the upper path.
  for (const [t, l, r] of [
    [0, -0.2, 0],
    [LENGTH, 0, -0.2],
  ] as const) {
    wall.quad(at(t, l, -0.3), at(t, r, -0.3), at(t, r, 4), at(t, l, 4), [0, 0, 0.2, 0, 0.2, 4.3, 0, 4.3]);
  }
  // Four slender horizontal tubes, following the incline, and vertical posts every 2 m.
  const tube = (a: Point, b: Point, radius: number) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    const horizontal = Math.hypot(dx, dz);
    const ux = horizontal > 0.001 ? -dz / horizontal : 1,
      uz = horizontal > 0.001 ? dx / horizontal : 0;
    const vx = (-dy * uz) / len,
      vy = horizontal / len,
      vz = (dy * ux) / len;
    const point = (p: Point, angle: number): Point => [
      p[0] + radius * (ux * Math.cos(angle) + vx * Math.sin(angle)),
      p[1] + radius * vy * Math.sin(angle),
      p[2] + radius * (uz * Math.cos(angle) + vz * Math.sin(angle)),
    ];
    for (let k = 0; k < 6; k++) {
      const q = (k * Math.PI) / 3,
        r = ((k + 1) * Math.PI) / 3;
      steel.quad(point(a, q), point(b, q), point(b, r), point(a, r), [0, 0, len, 0, len, radius, 0, radius]);
    }
  };
  // Paired lighting frames project over the approach from the handrail.
  for (const t of [0, 1.8, 10, 20, 30]) {
    const top = at(t, WIDTH, 3.1);
    tube(at(t, WIDTH), top, 0.068);
    tube(top, at(t, WIDTH - 2.8, 3.1), 0.074);
  }
  const bays = Math.ceil(LENGTH / 2);
  for (let i = 0; i < bays; i++) {
    const a = (LENGTH * i) / bays,
      b = (LENGTH * (i + 1)) / bays;
    for (const h of [0.27, 0.52, 0.77, 1.02]) tube(at(a, WIDTH, h), at(b, WIDTH, h), 0.025);
  }
  for (let i = 0; i <= bays; i++) {
    const t = (LENGTH * i) / bays;
    tube(at(t, WIDTH, 0), at(t, WIDTH, 1.05), 0.035);
  }
  return [
    { layer: "parkPlaza", part: plaza.part() },
    { layer: "concrete", part: ramp.part() },
    { layer: "parkWall", part: wall.part() },
    { layer: "kerb", part: steel.part() },
    { layer: "panot", part: paving.part() },
    { layer: "concrete", part: white.part() },
    { layer: "parkBlue", part: blue.part() },
    { layer: "grass", part: planting.part() },
  ];
}
