import { shopPoints, shopPosition } from "./frontage";
import { canopy, fascia } from "./shop-relief";
import { ATTACHED, LAYER, OPENING, pack, type Frame, type Opening, type SolidWriter } from "./writers";

// Street edges run left to right from the pavement. A split or reversed edge invalidates the survey.
const sites: Record<string, { kind: "rambla" | "sewing" | "square"; edge: [number, number, number, number] }> = {
  "5998017DF2959H.4": { kind: "rambla", edge: [274.86, 380.95, 277.58, 388.8] },
  "5802809DG2050B.1": { kind: "sewing", edge: [174.17, 2.55, 177.88, 4.49] },
  "5702028DG2050B.8": { kind: "square", edge: [142.66, 57.51, 143.83, 45.26] },
};

function matches(f: Frame, [x, z, bx, bz]: readonly number[]) {
  return (
    Math.hypot(f.x - x!, f.z - z!) < 0.01 && Math.hypot(f.x + f.tx * f.length - bx!, f.z + f.tz * f.length - bz!) < 0.01
  );
}

function categories(f: Frame, points: readonly number[][]) {
  const anchors = [];
  for (const point of points) {
    const u = shopPosition(f, point);
    if (u !== undefined) anchors.push({ u, sign: point[2]! });
  }
  return anchors.sort((a, b) => a.u - b.u);
}

interface Pane {
  start: number;
  end: number;
  type: Opening;
  width: number;
  height: number;
  sill: number;
  reveal: number;
  arch: number;
  color: number;
}
interface Band {
  start: number;
  end: number;
  sign: number;
  cloth?: number;
}
interface Front {
  panes: Pane[];
  bands: Band[];
  lintel: number;
  wood: boolean;
}

const wood = 0x77412a;
function pane(front: Front, end: number, type: Opening, rgb: number) {
  const start = front.panes.at(-1)?.end ?? 0;
  const display = type === OPENING.shop;
  const entry = type === OPENING.door;
  const sill = display ? 0.27 : 0.03;
  const narrow = entry && end - start < 1.6;
  front.panes.push({
    start,
    end,
    type,
    width: end - start - (entry && !narrow ? 0.42 : 0.16),
    height: front.lintel - sill,
    sill,
    reveal: display ? 0.15 : 0.29,
    arch: narrow ? 0.38 : 0,
    color: pack(rgb, type === OPENING.blind ? 255 : 0),
  });
}

function squareFront(front: Front, length: number, shops: ReturnType<typeof categories>) {
  if (shops.length !== 2 || shops[1]!.u - shops[0]!.u < 0.05) return;
  const left = length * 0.345,
    right = length * 0.67;
  pane(front, left * 0.65, OPENING.shop, 0x70342e);
  pane(front, left, OPENING.glassDoor, 0x70342e);
  pane(front, length * 0.44, OPENING.door, 0x423629);
  pane(front, right, OPENING.blind, 0x33527c);
  pane(front, right + 1.4, OPENING.glassDoor, 0x28251f);
  pane(front, length, OPENING.shop, 0x28251f);
  front.bands.push(
    { start: 0, end: left, sign: shops[0]!.sign, cloth: 0x812533 },
    { start: right, end: length, sign: shops[1]!.sign },
  );
  return front;
}

export function surveyedFront(id: string, f: Frame, clear: number, points?: readonly number[][]) {
  const site = sites[id];
  if (!site || !matches(f, site.edge)) return;
  const length = f.length;
  const shops = categories(f, points ?? shopPoints(id) ?? []);
  const front: Front = {
    panes: [],
    bands: [],
    lintel: Math.min(2.84, Math.max(1.98, clear - 0.8)),
    wood: site.kind === "sewing",
  };
  if (site.kind === "rambla") {
    const end = length * 0.75;
    if (shops.length !== 1 || shops[0]!.u >= end) return;
    pane(front, end * 0.36, OPENING.shop, 0x443b34);
    pane(front, end * 0.64, OPENING.glassDoor, 0x443b34);
    pane(front, end, OPENING.shop, 0x443b34);
    pane(front, length, OPENING.door, 0x514b44);
    front.bands.push({ start: 0, end, sign: shops[0]!.sign });
  } else if (site.kind === "sewing") {
    // No mapped point here. The address and the photographed corner establish the sewing category.
    if (shops.length) return;
    pane(front, length * 0.65, OPENING.shop, wood);
    pane(front, length, OPENING.glassDoor, wood);
    front.bands.push({ start: 0, end: length, sign: 2, cloth: 0xac2029 });
  } else {
    return squareFront(front, length, shops);
  }
  return front;
}

function woodwork(solid: SolidWriter, f: Frame, base: number, front: Front) {
  const timber = pack(wood, LAYER.plain);
  const joint = front.panes[0]!.end;
  for (const u of [0.09, joint, f.length - 0.09])
    solid.box(f, u - 0.07, u + 0.07, base, base + front.lintel, 0, 0.07, timber, ATTACHED);
  solid.box(f, 0.16, joint - 0.07, base, base + 0.26, 0, 0.055, timber, ATTACHED);
  solid.box(f, 0.02, f.length - 0.02, base + front.lintel, base + front.lintel + 0.06, 0, 0.07, timber, ATTACHED);
}

export function dressFront(front: Front, solid: SolidWriter, wall: { frame: Frame; ground: number }, top: number) {
  const { frame: f, ground } = wall;
  const y = ground + front.lintel;
  if (front.wood) woodwork(solid, f, ground, front);
  for (const { start, end, sign, cloth } of front.bands) {
    const width = end - start - 0.32;
    const height = Math.min(0.54, top - y - 0.23);
    if (height >= 0.3 && width >= 1.4) fascia(solid, f, sign, { c: (start + end) / 2, width, y: y + 0.09, height });
    // Keep the valance above heads and the fascia clear below the balcony slab.
    const out = Math.min(0.94, width * 0.28, (y - ground - 2.37) / 0.42);
    if (cloth !== undefined && out >= 0.48 && width >= 2.2 && height >= 0.3)
      canopy(solid, f, pack(cloth, LAYER.plain), { u0: start + 0.14, u1: end - 0.14, y: y + 0.03, out });
  }
}
