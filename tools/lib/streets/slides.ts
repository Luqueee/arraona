// The water slides of La Bassa and their tower. Lines and heights are read off the LiDAR and the ICGC orthophoto; the
// stairs are simplified to two flights, the yellow tube to one and a half open turns.
import { cellCentre, type CellId, type Deck } from "../../../app/game/contracts";
import { round } from "./seams";

export const SLIDES_CELL: CellId = "2_1";
/** Paving under the tower, y. */
const GROUND = -65.28;
const WAY = 1548836758;

/** x, z on the map and metres above the paving. */
type Line = [x: number, z: number, up: number][];
interface Part {
  line: Line;
  width: number;
  /** Up to 0.5 m the game draws a solid edge, above that a railing. */
  edge: number;
  /** A pillar under every nth point of the line. */
  every: number;
}

/** The yellow tube goes down around this point. */
const TUBE = { x: 1634.6, z: 1163.6, radius: 4, turns: 1.5, from: 6, to: 0.4 };
const tube: Line = Array.from({ length: 25 }, (_, k) => {
  const [t, a] = [k / 24, Math.PI - (k / 24) * TUBE.turns * 2 * Math.PI];
  return [
    TUBE.x + TUBE.radius * Math.cos(a),
    TUBE.z + TUBE.radius * Math.sin(a),
    TUBE.from + (TUBE.to - TUBE.from) * t,
  ];
});

const PARTS: Part[] = [
  // The long chute with the loop.
  {
    line: [
      [1622.5, 1153.5, 8],
      [1619, 1153.7, 7.1],
      [1616.8, 1153.2, 6.8],
      [1615.6, 1151.8, 6.4],
      [1615.4, 1149.8, 6],
      [1615.8, 1147.5, 5.7],
      [1616.1, 1145.4, 5.5],
      [1616, 1143.4, 5.3],
      [1615.1, 1141.6, 5.1],
      [1613.5, 1140.3, 4.9],
      [1611.5, 1139.9, 4.7],
      [1609.5, 1140.4, 4.5],
      [1607.6, 1141.7, 4.3],
      [1606.6, 1143.5, 4],
      [1606.7, 1145.5, 3.7],
      [1607.5, 1147.5, 3.4],
      [1608.7, 1149.5, 3],
      [1609.7, 1151.5, 2.7],
      [1610.3, 1153.5, 2.4],
      [1610.4, 1155.5, 2.1],
      [1609.9, 1157.4, 1.8],
      [1608.7, 1159.1, 1.5],
      [1607, 1160.8, 1.2],
      [1605, 1162.5, 0.95],
      [1602.5, 1164.5, 0.7],
      [1599.5, 1166.8, 0.45],
      [1595, 1170.6, 0.3],
    ],
    width: 1.4,
    edge: 0.45,
    every: 4,
  },
  // The short chute.
  {
    line: [
      [1629, 1159.5, 3.5],
      [1625.5, 1159.2, 3],
      [1622, 1158.9, 2.6],
      [1619.5, 1158.7, 2.4],
      [1617.4, 1158.9, 2.2],
      [1615.4, 1159.8, 1.9],
      [1613.5, 1161.1, 1.6],
      [1611, 1163, 1.35],
      [1608.7, 1165, 1.05],
      [1606.5, 1167, 0.8],
      [1604.5, 1168.9, 0.6],
      [1600, 1173.4, 0.3],
    ],
    width: 1.4,
    edge: 0.45,
    every: 3,
  },
  {
    line: [
      [1628.5, 1153.4, 8],
      [1628.9, 1156.5, 7.4],
      [1629.5, 1160.5, 6.6],
      [1630.6, 1163.6, 6],
    ],
    width: 1,
    edge: 0.45,
    every: 2,
  },
  { line: tube, width: 1, edge: 0.45, every: 6 },
  // Platform and two flights of stairs.
  {
    line: [
      [1622.4, 1151.6, 8],
      [1629.2, 1151.6, 8],
    ],
    width: 4.4,
    edge: 1.1,
    every: 1,
  },
  {
    line: [
      [1629.2, 1148.4, 0],
      [1621.6, 1148.4, 4],
    ],
    width: 1.6,
    edge: 1,
    every: 1,
  },
  {
    line: [
      [1621.6, 1150.1, 4],
      [1629.2, 1148.9, 8],
    ],
    width: 1.2,
    edge: 1,
    every: 1,
  },
];

export const slideDecks = (): Deck[] => {
  const c = cellCentre(SLIDES_CELL);
  return PARTS.map(({ line, width, edge, every }) => ({
    way: WAY,
    foot: true,
    path: line.flatMap(([x, z, up]) => [round(x - c.x), round(GROUND + up), round(z - c.z)]),
    width,
    walks: [0, 0],
    thickness: 0.15,
    parapet: edge,
    piers: line.flatMap(([x, z, up], i) =>
      i % every === 0 && up > 0.8 ? [{ x: round(x - c.x), z: round(z - c.z), along: 0.25, across: 0.25 }] : [],
    ),
  }));
};
