import type { Sink, Wall } from "../walls";
import { FACE, LAYER, OPENING, SHUTTER, pack } from "../writers";
import { aluminium, glass, west, crown, mullion, soffit, frontage } from "./facades";

export function glassTower(sink: Sink, wall: Wall, top: number) {
  const { solid } = sink;
  const { frame, lo, ground } = wall;
  const w = frame.length;
  const lobby = Math.min(top, ground + 4);
  if (lo < lobby) frontage(sink, wall, lobby);
  const start = Math.max(lo, lobby);
  if (start < top) {
    solid.box(frame, 0, w, start, top, -0.1, 0, pack(0x465f76, LAYER.curtain), FACE.front);
    solid.box(frame, 0, Math.min(0.13, w), start, top, 0, 0.07, mullion);
    // Each ribbon window has a fine horizontal transom midway through the glass.
    for (let y = 6 + Math.ceil((start - 6) / 3.08) * 3.08; y + 0.035 < top; y += 3.08) {
      solid.box(frame, 0, w, y, y + 0.035, 0, 0.025, aluminium, FACE.front);
    }
    solid.box(frame, 0, w, Math.max(start, top - 0.18), top, 0, 0.09, aluminium);
  }
}

export function millenium(sink: Sink, wall: Wall, top: number) {
  const { solid } = sink;
  const { frame, lo, ground } = wall;
  const w = frame.length;
  const front = frame.nx < -0.98 && w > 19;
  solid.box(frame, 0, w, lo, top, -0.1, 0, front ? west : top > 71 ? crown : glass, FACE.front);
  if (front) {
    // Two recessed-looking service bands interrupt the lower curtain wall.
    for (const y of [27.5, 29.5]) {
      if (y >= lo && y + 0.2 <= top)
        solid.box(frame, 0, w, y, y + 0.2, 0, 0.025, mullion, FACE.front);
    }
  }
  if (front && lo <= ground && top > ground + 4) {
    // Entrance facing the Paraires crossing, below the uninterrupted curtain wall.
    const centre = w / 2;
    const lintel = ground + 3.25;
    solid.box(frame, centre - 4.5, centre + 4.5, lintel, lintel + 0.24, 0, 1.65, soffit);
    solid.box(frame, centre - 4.5, centre + 4.5, lintel, lintel + 0.25, 1.65, 1.7, aluminium);
    for (let i = -3; i <= 3; i++) {
      const x = centre + i * 1.34;
      solid.box(frame, x - 0.055, x + 0.055, ground, lintel, 0, 0.12, mullion);
    }
    solid.box(frame, centre - 4.08, centre + 4.08, ground + 2.45, ground + 2.54, 0, 0.12, mullion);
    for (const x of [centre - 0.15, centre + 0.15])
      solid.box(frame, x - 0.025, x + 0.025, ground + 0.85, ground + 1.55, 0.02, 0.13, aluminium);
  }
  if (w > 1 && top > 64) {
    solid.box(frame, 0, w, top - 0.14, top, -0.06, 0.05, aluminium);
    // Narrow silver corner profiles outline both the tower and its inset crown.
    solid.box(frame, 0, 0.14, lo, top, 0, 0.065, aluminium);
    solid.box(frame, w - 0.14, w, lo, top, 0, 0.065, aluminium);
  }
}

export function lakeResidence(sink: Sink, wall: Wall, top: number, residence: boolean) {
  const { solid, facade } = sink;
  const { frame, lo, ground, seed } = wall;
  const w = frame.length;
  const cladding = pack(residence ? 0xf2f3f2 : 0xf6f3e8, LAYER.stone);
  const base = residence ? 18 : 7;
  const floor = residence ? 4 : 3.05;
  const rows = Math.max(0, Math.round((top - base - 0.8) / floor));
  const across = Math.max(1, Math.round(w / (residence ? 2.8 : 3.55)));
  const start = Math.max(base, lo);
  if (lo < base) {
    const end = Math.min(base, top);
    const head = Math.min(end, ground + 4.5);
    if (head > lo) frontage(sink, wall, head);
    const lower = Math.max(lo, head);
    if (end > lower) {
      solid.box(frame, 0, w, lower, end, -0.1, 0, pack(0x314747, LAYER.curtain), FACE.front);
      solid.box(frame, 0, w, Math.max(lower, end - 0.32), end, 0, 0.27, mullion);
    }
  }
  if (top <= start) return;
  if (!rows || w < 1.8 || start >= top - 0.8) {
    solid.box(frame, 0, w, start, top, -0.1, 0, cladding, FACE.front);
    return;
  }
  facade.quad(frame, 0, w, start, top - 0.8, top - 0.8, base, {
    cellW: w / across,
    cellH: (top - 0.8 - base) / rows,
    openW: Math.min(w / across - 0.45, residence ? 1.38 : 2.45),
    openH: 1.72,
    sill: 0.76,
    reveal: 0.23,
    arch: 0,
    type: OPENING.glazing,
    ground,
    top,
    plinth: -200,
    seed,
    wall: cladding,
    trim: pack(0xc1bdb4),
    frame: pack(0x445059),
    shutter: pack(0, SHUTTER.none),
  });
  solid.box(frame, 0, w, top - 0.8, top, -0.1, 0.035, cladding, FACE.front);
  if (residence && frame.nx < -0.9) {
    const colors = [0xa15a41, 0xd4ad50, 0xa54247];
    const openingWidth = Math.min(w / across - 0.45, 1.38);
    for (let i = 0; i < across; i++) {
      const x = ((i + 0.5) * w) / across + openingWidth / 2;
      for (let j = 0; j < rows; j++) {
        const y = base + (j * (top - 0.8 - base)) / rows + 0.76;
        if (y < start || y + 1.72 > top - 0.8) continue;
        // Dark infill panels and occasional coloured reveals break up the white grid.
        if ((i * 3 + j) % 7 === 0)
          solid.box(frame, x, x + 0.24, y, y + 1.72, 0, 0.04, mullion, FACE.front);
        else if ((i + 2 * j) % 4 === 0)
          solid.box(frame, x, x + 0.09, y, y + 1.72, 0, 0.065, pack(colors[(i + j) % 3]!, LAYER.iron));
      }
    }
  }
}
