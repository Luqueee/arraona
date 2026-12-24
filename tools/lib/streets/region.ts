import * as ClipperLib from "clipper-lib";
import type { Ring } from "../../../app/game/contracts";
import type { Polygon } from "../buildings/geom";

/** A set of non-overlapping areas on an integer centimetre grid, so results of one operation feed the next exactly. */
export type Region = ClipperLib.Paths;

const CM = 100;
const { pftNonZero, pftEvenOdd } = ClipperLib.PolyFillType;
const { ptSubject, ptClip } = ClipperLib.PolyType;

const toPath = (ring: Ring): ClipperLib.Path => {
  const p: ClipperLib.Path = [];
  for (let i = 0; i < ring.length; i += 2) p.push({ X: Math.round(ring[i]! * CM), Y: Math.round(ring[i + 1]! * CM) });
  return p;
};

function run(op: number, a: Region, b: Region, fill = pftNonZero): Region {
  const c = new ClipperLib.Clipper();
  c.AddPaths(a, ptSubject, true);
  if (b.length) c.AddPaths(b, ptClip, true);
  const out: Region = [];
  c.Execute(op, out, fill, fill);
  return out;
}

/** Even-odd: a ring inside another is a hole whatever its direction. */
export const regionOf = (rings: Ring[]): Region => run(ClipperLib.ClipType.ctUnion, rings.map(toPath), [], pftEvenOdd);

/** Union of polygons that may overlap each other. */
export function unionOf(polygons: Polygon[]): Region {
  const paths = polygons.flatMap((p) => (p.holes.length ? regionOf([p.ring, ...p.holes]) : [ccw(toPath(p.ring))]));
  return run(ClipperLib.ClipType.ctUnion, paths, []);
}

const ccw = (p: ClipperLib.Path) => (ClipperLib.Clipper.Area(p) < 0 ? p.reverse() : p);

export const union = (a: Region, b: Region): Region => run(ClipperLib.ClipType.ctUnion, a, b);
export const subtract = (a: Region, b: Region): Region => run(ClipperLib.ClipType.ctDifference, a, b);
export const intersect = (a: Region, b: Region): Region => run(ClipperLib.ClipType.ctIntersection, a, b);

export function offset(a: Region, metres: number, round = true): Region {
  const c = new ClipperLib.ClipperOffset(2, 1.5);
  c.AddPaths(a, round ? ClipperLib.JoinType.jtRound : ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const out: Region = [];
  c.Execute(out, metres * CM);
  return out;
}

/** Net area in m². */
export const areaOf = (a: Region): number =>
  a.reduce((s, p) => s + ClipperLib.Clipper.Area(p), 0) / (CM * CM);

/** Splits a region into polygons with their holes; rings follow the contract's orientation. */
export function polygonsOf(a: Region): Polygon[] {
  const c = new ClipperLib.Clipper();
  c.AddPaths(a, ptSubject, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(ClipperLib.ClipType.ctUnion, tree, pftNonZero, pftNonZero);
  const out: Polygon[] = [];
  const visit = (node: ClipperLib.PolyNode) => {
    for (const outer of node.Childs()) {
      const holes = outer.Childs();
      out.push({ ring: toRing(outer.Contour(), true), holes: holes.map((h) => toRing(h.Contour(), false)) });
      holes.forEach(visit);
    }
  };
  visit(tree);
  return out;
}

function toRing(p: ClipperLib.Path, exterior: boolean): Ring {
  // Local z grows southwards, so a positive shoelace in (x, z) is clockwise on a north-up map.
  const ordered = ClipperLib.Clipper.Area(p) < 0 === exterior ? p : p.slice().reverse();
  return ordered.flatMap((v) => [v.X / CM, v.Y / CM]);
}
