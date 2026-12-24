import polygonClipping, { type MultiPolygon, type Pair } from "polygon-clipping";
import type { RawPart } from "./catastro";
import { cleanRing, signedArea } from "./geom";

const REF = "5501001DG2050B";
/** The cadastre halves the hall along a floor-count line that crosses its roof; the corner tower stays as it is. */
const HALL = [`${REF}_part1`, `${REF}_part2`];

// Breaks of the stepped roof, read off the LiDAR grid in local metres.
const LANTERN: Pair[] = [
  [-151.8, 95.5],
  [-150.5, 92],
  [-130, 84],
  [-127, 85.5],
  [-124.2, 93.5],
  [-131, 100],
  [-143, 107.5],
  [-148, 106.5],
];
const CLERESTORY: Pair[] = [
  [-160.5, 94],
  [-156.5, 87],
  [-130, 76.5],
  [-122.5, 77.5],
  [-120, 80],
  [-115.5, 92],
  [-119, 100.5],
  [-143, 115],
  [-150, 115.5],
  [-153.5, 112.5],
];
/** Level arms between the clerestory and the four corners. */
const ARMS: Pair[][] = [
  [
    [-178.5, 87.5],
    [-174.2, 77.5],
    [-171, 78.5],
    [-156, 86.5],
    [-160.5, 94.2],
    [-176, 88.7],
  ],
  [
    [-122, 58.5],
    [-112.5, 62.5],
    [-113, 65],
    [-120, 80.2],
    [-122.5, 77.5],
    [-128.2, 76.6],
    [-123, 61],
  ],
  [
    [-100.8, 95.5],
    [-99.5, 97],
    [-102.5, 106],
    [-105, 105],
    [-119, 100.6],
    [-115.5, 92],
  ],
  [
    [-162, 125],
    [-155.5, 119],
    [-153.7, 112.2],
    [-150, 115.5],
    [-143, 115],
    [-146, 123.5],
    [-148, 133],
    [-152, 135],
    [-161, 131],
  ],
];

/** Replaces the two cadastral halves with the roof planes the hall really has, so each gets its own height and slope. */
export function recutMarket(parts: RawPart[]): RawPart[] {
  const halves = parts.filter((p) => HALL.includes(p.id));
  const [a, b] = halves;
  if (!a || !b) throw new Error("Mercat Central: cadastral parts not found");
  const outline = (p: RawPart): Pair[] => p.ring.flatMap((x, i): Pair[] => (i % 2 ? [] : [[x, p.ring[i + 1]!]]));
  const hall = polygonClipping.union([outline(a)], [outline(b)]);
  const upper: Pair[][] = [CLERESTORY];
  const pieces: MultiPolygon = [
    [LANTERN],
    ...polygonClipping.difference(upper, [LANTERN]),
    ...ARMS.flatMap((arm) => polygonClipping.difference(polygonClipping.intersection(hall, [arm]), upper)),
    ...polygonClipping.difference(hall, upper, ...ARMS.map((arm) => [arm])),
  ];
  const cut = pieces.flatMap((rings, i): RawPart[] => {
    const [ring, ...holes] = rings.map((r, k) => {
      const flat = r.flatMap(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]);
      return cleanRing(flat, k === 0);
    });
    if (!ring || signedArea(ring) < 2) return [];
    return [{ ...a, id: `${REF}_part${10 + i}`, ring, holes: holes.filter((h) => h !== null) }];
  });
  return [...parts.filter((p) => !HALL.includes(p.id)), ...cut];
}
