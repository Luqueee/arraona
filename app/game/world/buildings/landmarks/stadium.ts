import { KERB, sampleTerrain, type BuildingPart, type Terrain } from "../../../contracts";
import { FACE, LAYER, makeFrame, pack, STANDING, type SolidWriter } from "../writers";

/** Nova Creu Alta: the open stand is one C-shaped parcel, ending at the covered west stand. */
export function addStadium(solid: SolidWriter, part: BuildingPart, terrain: Terrain) {
  const { ring, y1 } = part;
  const cx = -225,
    cz = 269;
  const blue = pack(0x285995, LAYER.plain),
    white = pack(0xe4e5e1, LAYER.plain);
  const step = pack(0x92979b, LAYER.concrete);
  // Expand matching vertices outwards so the terraces also join on the rounded corners.
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const f = makeFrame(ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!);
    const x = f.x - cx,
      z = f.z - cz;
    const depth = -(x * f.nx + z * f.nz);
    if (depth < 0.75 * Math.hypot(x, z)) continue;
    const along = x * f.tx + z * f.tz;
    const w = f.length;
    const uv = [0, 0, w, 0, w, 0.7, 0, 0.7];
    for (let k = 0; k < 10; k++) {
      const a = k * 0.014,
        b = a + 0.014;
      const h = y1 + k * 0.36;
      const left = along * a,
        right = left + w * (1 + a);
      const row = k === 2 || k === 6 || k === 9 ? blue : white;
      solid.quad(
        f,
        [left, h, -depth * a, right, h, -depth * a, right, h + 0.36, -depth * a, left, h + 0.36, -depth * a],
        uv,
        row,
      );
      solid.quad(
        f,
        [
          left,
          h + 0.36,
          -depth * a,
          right,
          h + 0.36,
          -depth * a,
          w + (along + w) * b,
          h + 0.36,
          -depth * b,
          along * b,
          h + 0.36,
          -depth * b,
        ],
        uv,
        row,
      );
    }
    const outer = 0.14;
    solid.box(
      f,
      along * outer,
      w + (along + w) * outer,
      y1 - 0.1,
      y1 + 3.6,
      -depth * outer - 0.08,
      -depth * outer,
      step,
      FACE.back,
    );
    // Continuous blue sponsor fascia along the back of the open stands.
    solid.box(
      f,
      along * outer,
      w + (along + w) * outer,
      y1 + 3.6,
      y1 + 4.5,
      -depth * outer - 0.1,
      -depth * outer + 0.08,
      blue,
    );
  }
  // Pitch axes measured in the parcel's local metres. Follow the surveyed turf, not the stand's base.
  const field = makeFrame(cx, cz, cx + 1, cz - 0.095);
  function line(a: number, b: number, c: number, d: number) {
    const n = Math.ceil(Math.hypot(c - a, d - b) / 1.5);
    const f = makeFrame(
      cx + a * field.tx + b * field.nx,
      cz + a * field.tz + b * field.nz,
      cx + c * field.tx + d * field.nx,
      cz + c * field.tz + d * field.nz,
    );
    const height = (u: number) => sampleTerrain(terrain, f.x + f.tx * u, f.z + f.tz * u) + KERB + 0.025;
    let h = height(0);
    for (let i = 0; i < n; i++) {
      const u = (f.length * i) / n,
        v = (f.length * (i + 1)) / n,
        next = height(v);
      solid.quad(f, [u, h, 0.07, v, next, 0.07, v, next, -0.07, u, h, -0.07], [0, 0, 1, 0, 1, 1, 0, 1], white);
      h = next;
    }
  }
  line(-34, 0, 34, 0);
  for (const sign of [-1, 1]) {
    const end = sign * 52.5;
    const bar = sampleTerrain(terrain, cx + field.nx * end, cz + field.nz * end) + KERB + 2.44;
    for (const x of [-3.72, 3.72])
      solid.box(field, x - 0.06, x + 0.06, bar - 2.8, bar, end - 0.06, end + 0.06, white, STANDING);
    solid.box(field, -3.78, 3.78, bar, bar + 0.12, end - 0.06, end + 0.06, white, STANDING | FACE.bottom);
    line(-34, end, 34, end);
    line(34 * sign, -52.5, 34 * sign, 52.5);
    for (const [width, depth] of [
      [20.16, 16.5],
      [9.16, 5.5],
    ] as const) {
      const inner = end - sign * depth;
      line(-width, inner, width, inner);
      for (const x of [-width, width]) line(x, end, x, inner);
    }
  }
  for (let i = 0; i < 40; i++) {
    const a = (i * Math.PI) / 20,
      b = ((i + 1) * Math.PI) / 20;
    line(9.15 * Math.cos(a), 9.15 * Math.sin(a), 9.15 * Math.cos(b), 9.15 * Math.sin(b));
  }
}
