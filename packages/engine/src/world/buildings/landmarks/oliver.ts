import type { Sink, Wall } from "../walls";
import { FACE, LAYER, OPENING, SHUTTER, pack } from "../writers";

const stone = pack(0xcbbd9e, LAYER.stone);
const plaster = pack(0xefe3cd, LAYER.plaster);
const depth = 1.2;

/** Close the stone above each arch and turn its underside back to the recessed glazing. */
function arch({ solid }: Sink, { frame: f }: Wall, first: number, radius: number) {
  const spring = first - 0.38 - radius;
  const steps = 16;
  const bay = f.length / 5;
  const length = (Math.PI * radius) / steps;
  const underside = [0, 0, length, 0, length, depth, 0, depth];
  for (let i = 0; i < 5; i++) {
    const center = (i + 0.5) * bay;
    let x = center - radius;
    let y = spring;
    for (let j = 1; j <= steps; j++) {
      const angle = (j * Math.PI) / steps;
      const a = center - radius * Math.cos(angle);
      const b = spring + radius * Math.sin(angle);
      solid.quad(f, [x, y, 0, a, b, 0, a, first, 0, x, first, 0], [x, y, a, b, a, first, x, first], stone);
      solid.quad(f, [x, y, -depth, a, b, -depth, a, b, 0, x, y, 0], underside, stone);
      x = a;
      y = b;
    }
  }
}

export function oliverArcade(sink: Sink, wall: Wall, first: number, top: number) {
  const { frame: f, ground, lo, seed } = wall;
  const { solid } = sink;
  const bay = f.length / 5;
  const radius = (bay - 0.85) / 2;
  const spring = first - 0.38 - radius;
  solid.box(f, 0, f.length, lo, ground, -depth, 0, stone, FACE.top | FACE.front);
  for (let i = 0; i <= 5; i++) {
    const x = i * bay;
    const start = Math.max(0, x - 0.425);
    const end = Math.min(f.length, x + 0.425);
    solid.box(f, start, end, ground, first, -depth, 0, stone, FACE.front);
    solid.box(f, start, end, ground, spring, -depth, 0, stone, FACE.left | FACE.right);
    solid.box(f, x - 0.26, x + 0.26, lo, spring, 0, 0.18, stone);
    solid.box(f, x - 0.36, x + 0.36, spring - 0.14, spring + 0.02, 0, 0.25, plaster);
  }
  arch(sink, wall, first, radius);
  const back = { ...f, x: f.x - f.nx * depth, z: f.z - f.nz * depth };
  sink.facade.quad(back, 0, f.length, ground, first, first, ground, {
    cellW: bay,
    cellH: first - ground,
    openW: 2 * radius,
    openH: first - ground - 0.38,
    sill: 0.03,
    reveal: 0.24,
    arch: radius,
    type: OPENING.glassDoor,
    ground,
    top,
    plinth: ground + 0.6,
    seed,
    wall: stone,
    trim: pack(0xd5c7ad, 75),
    frame: pack(0x3e3931),
    shutter: pack(0, SHUTTER.none),
  });
}
