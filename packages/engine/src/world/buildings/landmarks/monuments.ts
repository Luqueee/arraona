import type { Monument } from "./sites";
import type { Sink, Wall } from "../walls";
import { ATTACHED, FACE, LAYER, OPENING, RAIL, SHUTTER, makeFrame, pack, type Opening } from "../writers";

const stone = pack(0xcbbd9e, LAYER.stone);
const pale = pack(0xe0d4bd, LAYER.plaster);
const marketWall = pack(0xd5c4aa, LAYER.plaster);
const dark = pack(0x3e3931);
const trim = pack(0xd5c7ad, 75);
const noShutter = pack(0, SHUTTER.none);

/** Sant Roc: the portico spans three separate faces of the projecting central bay. */
export function addPortico({ solid, rail }: Sink, top: number) {
  const f = makeFrame(160.06, 211.02, 156.93, 200.56);
  const c = f.length / 2;
  const limestone = pack(0xf1e3c9, LAYER.stone);
  const iron = pack(0x302d28, LAYER.plain);
  const balcony = top - 8.2;
  solid.box(f, -0.15, f.length + 0.15, balcony - 0.24, balcony, -0.6, 1.16, limestone);
  rail.panel(f, 0, 1.08, f.length, 1.08, balcony, 1, RAIL.ornate, dark);
  for (const x of [0.19, 3.42, f.length - 3.42, f.length - 0.19]) {
    solid.box(f, x - 0.18, x + 0.18, balcony, top - 0.32, -0.56, 0.26, limestone);
    for (const y of [balcony, top - 0.6]) solid.box(f, x - 0.3, x + 0.3, y, y + 0.28, -0.56, 0.39, limestone);
    solid.box(f, x - 0.1, x + 0.1, balcony, balcony + 1.05, 0.98, 1.16, stone);
  }
  solid.box(f, -0.45, f.length + 0.45, top - 0.34, top, -0.6, 0.58, limestone);
  const uv = [0, 0, 1, 0, 1, 1, 0, 1];
  for (const side of [-1, 1]) {
    const a = side < 0 ? -0.35 : c,
      b = side < 0 ? c : f.length + 0.35;
    const left = top + (side < 0 ? 0.2 : 3.05),
      right = top + (side < 0 ? 3.05 : 0.2);
    solid.quad(f, [a, top, 0.22, b, top, 0.22, b, right, 0.22, a, left, 0.22], uv, pale);
    solid.quad(f, [a, left, 0.54, b, right, 0.54, b, right, -0.6, a, left, -0.6], uv, stone);
    solid.quad(f, [a, left - 0.2, 0.54, b, right - 0.2, 0.54, b, right, 0.54, a, left, 0.54], uv, limestone);
  }
  const cy = top + 1.18;
  const point = (angle: number, radius: number, d: number) => [
    c + radius * Math.cos(angle),
    cy + radius * Math.sin(angle),
    d,
  ];
  for (let i = 0; i < 36; i++) {
    const a = (i * Math.PI) / 18,
      b = ((i + 1) * Math.PI) / 18;
    solid.quad(
      f,
      [...point(a, 0.84, 0.38), ...point(b, 0.84, 0.38), ...point(b, 0.72, 0.38), ...point(a, 0.72, 0.38)],
      uv,
      iron,
    );
  }
  solid.box(f, c - 0.73, c + 0.73, cy - 0.73, cy + 0.73, 0.22, 0.35, pack(0xfff8ec, LAYER.plain));
  const stroke = (a: number, start: number, end: number, w: number) => {
    const vertex = (r: number, s: number) => [
      c + r * Math.cos(a) - s * Math.sin(a),
      cy + r * Math.sin(a) + s * Math.cos(a),
      0.4,
    ];
    solid.quad(f, [...vertex(start, -w), ...vertex(end, -w), ...vertex(end, w), ...vertex(start, w)], uv, iron);
  };
  for (let i = 0; i < 12; i++) stroke((i * Math.PI) / 6, 0.56, 0.68, 0.025);
  stroke(2.55, 0, 0.41, 0.04);
  stroke(0.52, 0, 0.54, 0.03);
}

/** Dress only exposed walls, retaining the surveyed footprint, roof and height of each part. */
export function monumentWall(kind: Monument, sink: Sink, wall: Wall, top: number): boolean {
  const { frame: f, lo, ground, profile, seed } = wall;
  const w = f.length;
  if (kind === "stadium") {
    if (top <= lo) return false;
    const concrete = pack(0xb4aea4, LAYER.concrete);
    sink.solid.box(f, 0, w, lo, top, -0.1, 0, concrete, FACE.front);
    if (top - ground > 8) {
      sink.solid.box(f, 0, w, top - 2.6, top - 0.55, 0, 0.04, pack(0x466278, LAYER.curtain));
      sink.solid.box(f, 0, w, top - 0.55, top, 0, 0.56, pack(0x275389, LAYER.metal));
    }
    return true;
  }
  if (kind === "fira" && top > lo) {
    // The exhibition hall combines dark steel framing, glazing and grey cladding.
    const end = top - ground > 17 && Math.abs(f.nz) > 0.8;
    const steel = pack(0x494f53, LAYER.metal);
    const color = end ? pack(0x507586, LAYER.curtain) : pack(0xaaa9a4, LAYER.concrete);
    for (let i = 2; i < profile.length; i += 2) {
      const a = profile[i - 2]!,
        b = profile[i]!,
        ya = profile[i - 1]!,
        yb = profile[i + 1]!;
      sink.solid.quad(f, [a, lo, 0, b, lo, 0, b, yb, 0, a, ya, 0], [a, lo, b, lo, b, yb, a, ya], color);
    }
    const bays = Math.max(1, Math.round(w / (end ? 2.25 : 5.6)));
    if (w >= 2)
      for (let j = 0; j <= bays; j++) {
        const u = 0.12 + (j * (w - 0.24)) / bays;
        sink.solid.box(f, u - 0.1, u + 0.1, lo, top, 0, 0.18, steel);
      }
    if (!end && w > 5 && top - lo > 4) {
      const glazedTop = Math.min(top - 1, ground + (top - ground) * 0.55);
      if (glazedTop > lo) sink.solid.box(f, 0, w, lo, glazedTop, 0, 0.04, pack(0x507586, LAYER.curtain), FACE.front);
      sink.solid.box(f, 0, w, glazedTop, glazedTop + 0.18, 0.04, 0.2, steel);
    }
    return true;
  }
  if (top <= lo || w < 1.5) return false;
  const h = top - ground;
  if (h < 3) return false;
  if (kind === "principal" && (f.nx < 0.95 || w < 16 || h < 10)) return false;
  if (kind === "oliver" && (f.nx > -0.9 || w < 18 || h < 12)) return false;
  const baseColor = kind === "market" ? marketWall : kind === "townhall" || kind === "principal" ? pale : stone;
  // The decoration stops at the eaves. Close the irregular gable above it to the measured ridge.
  for (let i = 2; i < profile.length; i += 2) {
    const a = profile[i - 2]!,
      b = profile[i]!,
      ya = profile[i - 1]!,
      yb = profile[i + 1]!;
    if (Math.max(ya, yb) <= top) continue;
    sink.facade.quad(f, a, b, top, ya, yb, top, {
      cellW: b - a,
      cellH: Math.max(ya, yb) - top,
      openW: 0,
      openH: 0,
      sill: 0,
      reveal: 0,
      arch: 0,
      type: OPENING.none,
      ground,
      top: Math.max(ya, yb),
      plinth: ground + 0.6,
      seed,
      wall: baseColor,
      trim,
      frame: dark,
      shutter: noShutter,
    });
  }
  const band = (
    bottom: number,
    end: number,
    count: number,
    width: number,
    height: number,
    sill: number,
    type: Opening,
    color = baseColor,
    arch = 0,
  ) => {
    bottom = Math.max(bottom, lo);
    end = Math.min(end, top);
    if (end <= bottom) return;
    sink.facade.quad(f, 0, w, bottom, end, end, bottom, {
      cellW: w / count,
      cellH: end - bottom,
      openW: Math.min(width, w / count - 0.25),
      openH: height,
      sill,
      reveal: 0.24,
      arch: arch || (type === OPENING.church ? 0.5 : type === OPENING.belfry ? 0.4 : 0),
      type,
      ground,
      top,
      plinth: ground + 0.6,
      seed,
      wall: color,
      trim,
      frame: dark,
      shutter: noShutter,
    });
  };
  const solid = (a: number, b: number, color = baseColor) => {
    a = Math.max(a, lo);
    b = Math.min(b, top);
    if (b > a) sink.solid.box(f, 0, w, a, b, -0.1, 0, color, FACE.front);
  };
  const ledge = (y: number, projection: number, color = stone) => {
    if (y > lo + 0.1 && y < top - 0.1) sink.solid.box(f, 0, w, y - 0.1, y + 0.1, 0, projection, color, ATTACHED);
  };
  if (kind === "oliver") {
    // Casal Pere Quart, Rambla 69. The lower middle three bays share a balcony.
    const bay = w / 5;
    const ochre = pack(0xd7b37f, LAYER.plaster);
    const plaster = pack(0xefe3cd, LAYER.plaster);
    const first = ground + h * 0.37,
      second = ground + h * 0.65;
    solid(lo, ground, stone);
    band(ground, first, 5, bay - 0.85, first - ground - 0.38, 0.03, OPENING.glassDoor, stone, (bay - 0.85) / 2);
    band(first, second, 5, 1.58, h * 0.205, 0.2, OPENING.glassDoor, ochre);
    band(second, top, 5, 1.42, h * 0.18, 0.2, OPENING.glassDoor, ochre);
    const balcony = (x: number, y: number, half: number, d: number) => {
      sink.solid.box(f, x - half, x + half, y, y + 0.18, 0, d, stone);
      sink.rail.panel(f, x - half, d, x + half, d, y + 0.18, 0.98, RAIL.ornate, dark);
      for (const u of [x - half, x + half]) sink.rail.panel(f, u, 0, u, d, y + 0.18, 0.98, RAIL.ornate, dark);
    };
    balcony(w / 2, first, bay + 1.35, 0.9);
    for (let i = 0; i < 5; i++) {
      const x = (i + 0.5) * bay;
      if (i === 0 || i === 4) balcony(x, first, 1.28, 0.83);
      balcony(x, second, 1.12, 0.59);
      sink.solid.box(f, x - 0.96, x + 0.96, first + h * 0.205 + 0.22, first + h * 0.205 + 0.36, 0, 0.18, plaster);
      sink.solid.box(f, x - 0.93, x + 0.93, second + h * 0.18 + 0.22, second + h * 0.18 + 0.34, 0, 0.15, plaster);
    }
    for (let i = 0; i <= 5; i++) {
      const x = i * bay;
      sink.solid.box(f, x - 0.26, x + 0.26, lo, first - 1.92, 0, 0.18, stone);
      sink.solid.box(f, x - 0.36, x + 0.36, first - 2.06, first - 1.9, 0, 0.25, plaster);
    }
    ledge(first, 0.26);
    ledge(top - 1.23, 0.14, plaster);
    ledge(top - 0.22, 0.37, plaster);
    for (let i = 0; i <= 60; i++) {
      const x = (i * w) / 60;
      const half = i % 12 === 0 ? 0.19 : 0.065;
      sink.solid.box(f, x - half, x + half, top - 0.15, top + 0.62, -0.08, 0.11, plaster);
    }
    sink.solid.box(f, 0, w, top + 0.62, top + 0.76, -0.12, 0.16, plaster);
    const uv = [0, 0, 1, 0, 1, 1, 0, 1];
    const medallion = (x: number, y: number, rx: number, ry: number, depth: number, fill: number, half = false) => {
      const count = half ? 24 : 16;
      const point = (i: number, r: number) => {
        const a = (i * Math.PI * (half ? 1 : 2)) / count;
        return [x + rx * r * Math.cos(a), y + ry * r * Math.sin(a), depth];
      };
      for (let i = 0; i < count; i++) {
        const a = point(i, 0.84),
          b = point(i + 1, 0.84);
        sink.solid.quad(f, [...point(i, 1), ...point(i + 1, 1), ...b, ...a], uv, plaster);
        sink.solid.quad(f, [...a, ...b, x, y, depth, x, y, depth], uv, fill);
      }
    };
    medallion(w / 2, top + 0.54, 2.4, 2.12, 0.21, ochre, true);
    medallion(w / 2, top + 1.28, 0.55, 0.81, 0.25, pale);
    for (let i = 0; i < 5; i++) medallion((i + 0.5) * bay, top - 0.79, 0.29, 0.26, 0.08, dark);
    return true;
  }
  if (kind === "principal") {
    // Carrer de Sant Pau: arcades and individual iron balconies below the attic.
    const piano = ground + h * 0.33,
      attic = ground + h * 0.73;
    solid(lo, ground, stone);
    band(ground, piano, 4, 2.85, h * 0.265, 0.04, OPENING.glassDoor, stone, 1.425);
    band(piano, attic, 4, 2.35, h * 0.31, 0.26, OPENING.glassDoor, pale, 1.175);
    band(attic, top, 4, 1.65, h * 0.125, 0.62, OPENING.factory);
    for (let i = 0; i < 4; i++) {
      const x = ((i + 0.5) * w) / 4;
      sink.solid.box(f, x - 1.39, x + 1.39, piano + 0.08, piano + 0.26, 0, 0.42, stone);
      sink.rail.panel(f, x - 1.32, 0.36, x + 1.32, 0.36, piano + 0.26, 1, RAIL.ornate, dark);
      if (i === 3) break;
      const cx = x + w / 8,
        cy = attic - 1.15;
      const point = (angle: number, r: number) => [cx + r * Math.cos(angle), cy + r * Math.sin(angle), 0.08];
      for (let j = 0; j < 20; j++) {
        const a = (j * Math.PI) / 10,
          b = ((j + 1) * Math.PI) / 10;
        const uv = [0, 0, 1, 0, 1, 1, 0, 1];
        sink.solid.quad(f, [...point(a, 0.44), ...point(b, 0.44), ...point(b, 0.34), ...point(a, 0.34)], uv, stone);
        sink.solid.quad(f, [...point(a, 0.34), ...point(b, 0.34), ...point(b, 0), ...point(a, 0)], uv, dark);
      }
    }
    ledge(piano, 0.24);
    ledge(attic, 0.18);
    ledge(top - 0.48, 0.24);
    ledge(top - 0.2, 0.4);
    return true;
  }
  if (kind === "tower") {
    const upper = ground + h * 0.68;
    const middle = ground + h * 0.45;
    solid(lo, middle);
    band(middle, upper, 1, Math.min(0.65, w * 0.22), Math.min(1.4, h * 0.08), 0.7, OPENING.church);
    band(upper, top, 1, Math.min(1.7, w * 0.55), Math.min(5, h * 0.2), 0.8, OPENING.belfry, stone);
    ledge(middle, 0.12);
    ledge(upper, 0.24);
    ledge(upper + 0.3, 0.16);
    ledge(top - 0.65, 0.16);
    ledge(top - 0.35, 0.24);
    return true;
  }
  if (kind === "market") {
    const count = Math.max(1, Math.round(w / 4.2));
    const split = Math.min(top - 0.5, ground + Math.min(2.4, h * 0.3));
    if (h > 12 && w >= 3 && w < 12) {
      solid(lo, ground, stone);
      band(ground, split, 1, Math.min(2.4, w - 0.5), Math.max(1, split - ground - 0.3), 0.05, OPENING.glassDoor, stone);
    } else solid(lo, split, stone);
    if (h > 12 && w >= 3 && w < 12) {
      const upper = split + (top - split) * 0.62;
      band(
        split,
        upper,
        1,
        Math.min(w - 0.8, 4.2),
        Math.max(0.5, upper - split - 0.7),
        0.35,
        OPENING.factory,
        marketWall,
        Math.min(w - 0.8, 4.2) / 2,
      );
      band(upper, top, 1, Math.min(1.4, w - 0.5), Math.max(0.5, top - upper - 0.7), 0.3, OPENING.factory);
      ledge(upper, 0.16);
    } else {
      band(split, top, count, 2.45, Math.max(0.5, Math.min(3.2, top - split - 1)), 0.4, OPENING.factory);
    }
    ledge(split, 0.12);
    ledge(top - 0.35, 0.22);
    if (w >= 6)
      for (let i = 0; i <= count; i++) {
        const u = Math.min(w - 0.14, Math.max(0.14, (i * w) / count));
        sink.solid.box(f, u - 0.14, u + 0.14, split, top - 0.25, 0, 0.15, stone);
      }
    return true;
  }
  if (kind === "townhall") {
    const count = Math.max(1, Math.round(w / 3.2));
    const split = Math.min(top - 2, ground + Math.min(4.5, h * 0.4));
    solid(lo, ground);
    band(ground, split, count, 1.6, Math.max(1, split - ground - 0.65), 0.05, OPENING.door, baseColor, 0.45);
    const attic = split + (top - split) * 0.68;
    band(split, attic, count, 1.25, Math.min(2.8, attic - split - 0.4), 0.2, OPENING.balconyDoor);
    band(attic, top, count, 1.15, Math.max(0.5, top - attic - 0.45), 0.2, OPENING.factory);
    ledge(split, 0.25);
    ledge(attic, 0.12);
    ledge(top - 0.35, 0.3);
    if (w > 3 && top - split > 2.5 && split > lo) {
      sink.solid.box(f, 0.04, w - 0.04, split - 0.12, split + 0.1, 0, 0.42, stone);
      sink.rail.panel(f, 0.12, 0.34, w - 0.12, 0.34, split + 0.1, 0.9, RAIL.ornate, dark);
    }
    return true;
  }
  // Narrow pointed windows and buttress-like piers on the exposed nave.
  const count = Math.max(1, Math.round(w / 5.2));
  const split = Math.min(top - 2, ground + Math.min(4, h * 0.3));
  if (f.z > 180 && f.nz > 0.5 && w > 2) {
    solid(lo, ground);
    band(ground, split, 1, Math.min(1.8, w - 0.3), Math.max(1, split - ground - 0.3), 0.05, OPENING.door, stone, 0.55);
  } else solid(lo, split);
  if (f.z > 180 && f.nz > 0.5 && w > 7 && h > 10) {
    // The west front has one prominent traceried window over the portal.
    const windowWidth = Math.min(4, w * 0.45);
    band(split, top, 1, windowWidth, Math.min(h * 0.48, top - split - 1), 0.8, OPENING.church);
    for (const offset of [-0.24, 0, 0.24]) {
      const x = w / 2 + offset * windowWidth;
      sink.solid.box(f, x - 0.035, x + 0.035, split + 0.8, Math.min(top - 1, split + h * 0.43), 0.03, 0.09, stone);
    }
  } else {
    band(split, top, count, 1.5, Math.min(5, top - split - 1), 0.5, OPENING.church);
  }
  ledge(top - 0.3, 0.17);
  if (w > 7)
    for (let i = 0; i <= count; i++) {
      const u = Math.min(w - 0.22, Math.max(0.22, (i * w) / count));
      sink.solid.box(f, u - 0.22, u + 0.22, Math.max(lo, ground), top - 0.3, 0, 0.28, stone);
    }
  return true;
}
