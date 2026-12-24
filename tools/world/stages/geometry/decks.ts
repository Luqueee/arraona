// Measures the bridges that streets run on: height of the asphalt every metre, from the ICGC LiDAR (CC BY 4.0). Writes
// data/cache/decks.json, which tools/world/stages/geometry/join.ts turns into the decks of streets.json. `bun tools/world/stages/geometry/decks.ts`; reading the
// points takes minutes, so DECKS=<way>,<way> measures only those bridges and keeps what the file has of the others.
import { createLazPerf } from "laz-perf";
import { cellCentre, type CellId, ORIGIN } from "@arraona/shared";
import { readPoints, sheetPath } from "../../lib/lidar";
import { BEFORE, type DecksFile, MEASURED, type MeasuredDeck } from "../../lib/streets/features/decks";
import { median } from "../../lib/streets/roads";

interface Bridge {
  name: string;
  way: number;
  cell: CellId;
  /** Ends of the bridge in OpenStreetMap, map coordinates. */
  from: [x: number, z: number];
  to: [x: number, z: number];
  /** Kerbs, and outer edges of the walkways, metres to the right of the line from end to end: LiDAR cross-sections. */
  kerbs: [left: number, right: number];
  edges: [left: number, right: number];
  /** Rows of pillars, metres from the start. */
  piers: number[];
}

// Nobody has published the thickness, the parapets or the pillars. The joints that the orthophoto shows across the
// B-140 every 30 m say where its pillars are; the other two have spans of the same order, and at the Pont de Sol i
// Padrís the pillars keep off the B-140 underneath.
const THICKNESS = 1.3;
const PARAPET = 1.05;
const BRIDGES: Bridge[] = [
  {
    name: "Camí de Torre-romeu, over the Ripoll",
    way: 131953852,
    cell: "1_0",
    from: [1396.9, 308.2],
    to: [1383.7, 189.2],
    kerbs: [-4.1, 3.55],
    edges: [-6.0, 5.4],
    piers: [30, 60, 90],
  },
  {
    name: "B-140, over the Ripoll",
    way: 44617518,
    cell: "2_2",
    from: [1578.6, 2024.0],
    to: [1696.4, 2046.3],
    kerbs: [-4.7, 4.85],
    edges: [-6.3, 6.1],
    piers: [16, 46, 76, 106],
  },
  {
    name: "Pont de Sol i Padrís, over the B-140",
    way: 44617516,
    cell: "1_2",
    from: [1100.4, 1558.8],
    to: [1126.0, 1629.6],
    kerbs: [-6.2, 2.65],
    edges: [-6.9, 5.95],
    piers: [28, 66],
  },
  // Pillars every 30 m or so, as at the others.
  {
    name: "Carretera de Caldes, over the Ripoll",
    way: 45262821,
    cell: "1_-1",
    from: [829.4, -858.9],
    to: [912.9, -993.4],
    kerbs: [-3.7, 3.45],
    edges: [-5.0, 5.0],
    piers: [32, 64, 95, 127],
  },
  // One span on a banked curve; the deck is level across, at the height of its middle.
  {
    name: "C-155, over a torrent",
    way: 44617002,
    cell: "1_-1",
    from: [1266.6, -1356.1],
    to: [1295.0, -1351.3],
    kerbs: [-5.3, 5.3],
    edges: [-6.4, 6.7],
    piers: [],
  },
];

/** The footbridge of La Bassa: middle line and width from the orthophoto and OpenStreetMap, map coordinates. */
const FOOTBRIDGE = {
  way: 131953828,
  cell: "2_1" as CellId,
  line: [
    [1586.4, 1273.0],
    [1590.9, 1256.0],
    [1594.2, 1243.1],
    [1596.3, 1234.1],
    [1597.1, 1227.2],
    [1597.0, 1220.7],
    [1596.9, 1212.0],
    [1596.0, 1203.9],
    [1596.0, 1193.5],
    [1596.4, 1189.3],
    [1598.2, 1185.4],
    [1600.9, 1181.6],
    [1604.4, 1177.9],
    [1615.5, 1168.3],
    [1622.0, 1165.7],
    [1628.4, 1165.3],
  ] as [x: number, z: number][],
  width: 5,
  /** Paving around the pool, where both ends come down. */
  ground: -65.28,
  /** The deck lies between these heights over the water; what is higher are people and awnings. */
  between: [0.7, 2.4],
  piers: [18, 34, 50, 66, 82, 98],
};

/** LiDAR classes of a road: ground, ground model key point, bridge. */
const PAVED = new Set([2, 8, 17]);
/** Half the strip in the middle of the carriageway that is measured, and the spread of the average along it, metres. */
const STRIP = 2;
const SPREAD = 2.5;

const only = process.env.DECKS?.split(",").map(Number);
const measured = only ? ((await Bun.file(MEASURED).json()) as DecksFile) : null;
const laz = await createLazPerf();
const decks: MeasuredDeck[] = [];
for (const { name, way, cell, from, to, kerbs, edges, piers } of BRIDGES) {
  const kept = only?.includes(way) ? undefined : measured?.roads.find((d) => d.way === way);
  if (kept) {
    decks.push(kept);
    continue;
  }
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const [dx, dz] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const middle = (kerbs[0] + kerbs[1]) / 2;
  const [x, z] = [from[0] - dz * middle, from[1] + dx * middle];

  const n = Math.ceil(length) + 2 * BEFORE + 1;
  const found: number[][] = Array.from({ length: n }, () => []);
  const sheets = new Set<string>();
  for (let s = -BEFORE; s <= length + BEFORE; s += 5)
    sheets.add(sheetPath(Math.floor((ORIGIN.e + x + dx * s) / 1000), Math.floor((ORIGIN.n - z - dz * s) / 1000)));
  for (const path of sheets)
    readPoints(laz, new Uint8Array(await Bun.file(path).arrayBuffer()), (e, north, altitude, kind) => {
      const [px, pz] = [e - ORIGIN.e - x, ORIGIN.n - north - z];
      if (Math.abs(pz * dx - px * dz) > STRIP || !PAVED.has(kind)) return;
      found[Math.round(px * dx + pz * dz) + BEFORE]?.push(altitude - ORIGIN.alt);
    });

  // A row or two of points missing under a parked car is filled in by its neighbours.
  const rough = found.map((v) => (v.length ? median(v) : NaN));
  const heights = rough.map((_, i) => {
    let [sum, weight] = [0, 0];
    rough.forEach((y, k) => {
      if (Number.isNaN(y) || Math.abs(k - i) > 3 * SPREAD) return;
      const w = Math.exp(-((k - i) ** 2) / (2 * SPREAD ** 2));
      sum += w * y;
      weight += w;
    });
    if (!weight) throw new Error(`${name}: no road for ${3 * SPREAD} m around metre ${i - BEFORE}`);
    return Math.round((sum / weight) * 1000) / 1000;
  });
  decks.push({
    way,
    cell,
    x,
    z,
    dx,
    dz,
    length,
    width: Math.round((kerbs[1] - kerbs[0]) * 100) / 100,
    walks: [kerbs[0] - edges[0], edges[1] - kerbs[1]].map((v) => Math.round(v * 100) / 100) as [number, number],
    thickness: THICKNESS,
    parapet: PARAPET,
    piers,
    heights,
  });
  console.log(
    `${name}: ${length.toFixed(0)} m, asphalt from y ${heights[BEFORE]} to ${heights[Math.round(length) + BEFORE]}`,
  );
}

if (measured && !only?.includes(FOOTBRIDGE.way)) {
  await Bun.write(MEASURED, JSON.stringify({ ...measured, roads: decks } satisfies DecksFile));
  process.exit();
}
const { line, width, ground, between, way, cell } = FOOTBRIDGE;
const centre = cellCentre(cell);
/** Middle line every 2 m, with the distance from the start. */
const steps: { x: number; z: number; tx: number; tz: number; s: number; heights: number[] }[] = [];
let run = 0;
line.slice(1).forEach(([bx, bz], i) => {
  const [ax, az] = line[i]!;
  const length = Math.hypot(bx - ax, bz - az);
  const [tx, tz] = [(bx - ax) / length, (bz - az) / length];
  for (let s = Math.ceil(run / 2) * 2; s < run + length; s += 2)
    steps.push({ x: ax + tx * (s - run), z: az + tz * (s - run), tx, tz, s, heights: [] });
  run += length;
});
readPoints(laz, new Uint8Array(await Bun.file(sheetPath(427, 4598)).arrayBuffer()), (e, north, altitude) => {
  const [x, z, over] = [e - ORIGIN.e, ORIGIN.n - north, altitude - ORIGIN.alt - ground];
  if (over < between[0]! || over > between[1]!) return;
  for (const p of steps) if (Math.hypot(p.x - x, p.z - z) < 1.8) p.heights.push(over);
});
// Ramps of 8 m at both ends; between them the deck is where most points lie, awnings and railings left aside.
const seen = steps.map((p) =>
  p.heights.length > 5 ? p.heights.sort((a, b) => a - b)[Math.floor(p.heights.length * 0.35)]! : NaN,
);
const heights = steps.map((p, i) => {
  const near = seen.slice(Math.max(0, i - 3), i + 4).filter((v) => !Number.isNaN(v));
  const level = near.length ? near.reduce((a, b) => a + b, 0) / near.length : 1.5;
  return ground + level * Math.min(1, p.s / 8, (run - p.s) / 8);
});
const spot = (s: number) => steps.reduce((a, b) => (Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a));
const cm = (v: number) => Math.round(v * 100) / 100;
const file: DecksFile = {
  roads: decks,
  foot: [
    {
      cell,
      deck: {
        way,
        foot: true,
        path: steps.flatMap((p, i) => [cm(p.x - centre.x), cm(heights[i]!), cm(p.z - centre.z)]),
        width,
        walks: [0, 0],
        thickness: 0.35,
        parapet: PARAPET,
        piers: FOOTBRIDGE.piers.map((s) => ({
          x: cm(spot(s).x - centre.x),
          z: cm(spot(s).z - centre.z),
          along: 0.4,
          across: 3.6,
        })),
      },
    },
  ],
};
console.log(
  `La Bassa, footbridge: ${run.toFixed(0)} m, over the water by ${heights.map((h) => (h - ground).toFixed(1)).join(" ")}`,
);
await Bun.write(MEASURED, JSON.stringify(file));
