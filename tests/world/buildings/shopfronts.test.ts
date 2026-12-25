import { expect, test } from "bun:test";
import { buildBuildings, type Chunked } from "@arraona/engine";
import { TERRAIN_N, type BuildingPart } from "@arraona/shared";

const rambla = ["5998017DF2959H.4", 274.86, 380.95, 277.58, 388.8] as const;
const corner = ["5802809DG2050B.1", 174.17, 2.55, 177.88, 4.49] as const;
const square = ["5702028DG2050B.8", 142.66, 57.51, 143.83, 45.26] as const;
type Site = readonly [string, number, number, number, number];
const terrain = new Float32Array(TERRAIN_N * TERRAIN_N);
function build([id, x, z, bx, bz]: Site, offset = 0, height = 12) {
  const ref = id.split(".")[0]!;
  const part: BuildingPart = {
    id,
    ref,
    year: 1900,
    use: "retail",
    y0: 0,
    y1: height,
    floors: height < 3 ? 1 : 3,
    holes: [],
    roof: { kind: "flat", ridgeY: height, axis: 0, color: "#999999" },
    ring: [x, z, bx, bz, bx + bz - z, bz + x - bx, x + bz - z, z + x - bx].map((v, i) => (i % 2 ? v : v + offset)),
    edges: [
      { k: "street", lo: 0 },
      { k: "party", lo: height },
      { k: "court", lo: 0 },
      { k: "party", lo: height },
    ],
  };
  const shopLights: { x: number; z: number; nx: number; nz: number; width: number }[] = [];
  const generator = buildBuildings([part], terrain, {}, shopLights);
  let result = generator.next();
  while (!result.done) result = generator.next();
  return { ...result.value, shopLights };
}
function attribute(chunk: Chunked, name: string) {
  const found = chunk.attributes.find((entry) => entry.name === name);
  if (!found) throw new Error(`Missing ${name} geometry attribute`);
  return found.array;
}

function panels(chunk: Chunked) {
  const p = attribute(chunk, "position"),
    open = attribute(chunk, "aOpen"),
    normal = attribute(chunk, "normal"),
    cell = attribute(chunk, "aCell");
  const result = [];
  for (let v = 0; v < p.length / 3; v += 4) {
    const k = v * 4,
      i = v * 3;
    const width = cell[k + 2]! / 1000;
    const span = Math.hypot(p[i + 3]! - p[i]!, p[i + 5]! - p[i + 2]!);
    result.push({
      front: normal[k] === normal[0] && normal[k + 2] === normal[2],
      type: open[k + 3],
      width,
      span: Math.round(span * 1000),
      y: p[i + 1],
      top: p[i + 7]!,
      sill: open[k],
      arch: open[k + 2],
    });
  }
  return result;
}
function details(chunk: Chunked) {
  const c = attribute(chunk, "aColor"),
    p = attribute(chunk, "position"),
    uv = attribute(chunk, "uv");
  const signs = [],
    cloth = [];
  for (let i = 0; i < c.length; i += 16) {
    const v = i / 4;
    if (c[i + 3] === 254) signs.push(Math.floor(uv[v * 2]! * 4) + 4 * Math.floor((1 - uv[v * 2 + 1]!) * 16));
    if (c[i] === 172 && c[i + 1] === 32 && c[i + 2] === 41)
      for (let j = v; j < v + 4; j++) cloth.push([p[3 * j]!, p[3 * j + 1]!, p[3 * j + 2]!] as const);
  }
  return { signs, cloth };
}

test("shop light sources match lit, uncovered display geometry", () => {
  let checked = 0;
  for (const site of [rambla, corner, square]) {
    const { facade, shopLights } = build(site);
    if (!facade) throw new Error("Missing facade geometry");
    const position = attribute(facade, "position");
    const opening = attribute(facade, "aOpen");
    const cell = attribute(facade, "aCell");
    const misc = attribute(facade, "aMisc");
    const frame = attribute(facade, "aFrame");
    const expected: { x: number; z: number; nx: number; nz: number; width: number }[] = [];
    for (let v = 0; v < position.length / 3; v += 4) {
      const k = v * 4;
      if (opening[k + 3] !== 4) continue;
      const lit = frame[k + 3] === 0 && Math.floor(misc[k + 3]! / 2) % 5 < 3;
      if (!lit) continue;
      const i = v * 3;
      const ax = position[i]!,
        az = position[i + 2]!;
      const bx = position[i + 3]!,
        bz = position[i + 5]!;
      const length = Math.hypot(bx - ax, bz - az);
      expected.push({
        x: (ax + bx) / 2,
        z: (az + bz) / 2,
        nx: -(bz - az) / length,
        nz: (bx - ax) / length,
        width: cell[k + 2]! / 1000,
      });
    }
    expect(shopLights).toHaveLength(expected.length);
    for (const [i, source] of shopLights.entries()) {
      const pane = expected[i]!;
      expect(source.x).toBeCloseTo(pane.x, 3);
      expect(source.z).toBeCloseTo(pane.z, 3);
      expect(source.nx).toBeCloseTo(pane.nx, 3);
      expect(source.nz).toBeCloseTo(pane.nz, 3);
      expect(source.width).toBeCloseTo(pane.width, 3);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(0);
});

test("two displays flank the Rambla entrance, separate from the right-hand portal", () => {
  const model = build(rambla);
  const panes = panels(model.facade!).slice(0, 4);
  expect(panes.map((p) => p.type)).toEqual([4, 12, 4, 6]);
  expect(panes[0]!.sill!).toBeGreaterThan(panes[1]!.sill!);
  for (const pane of panes) expect(pane.width * 1000).toBeLessThan(pane.span);
  expect(details(model.solid!).signs).toEqual([27]);
});

test("moving the edge outside survey tolerance keeps upper floors, courtyards and party walls identical", () => {
  for (const site of [rambla, corner, square]) {
    const original = build(site, 0.025);
    const selected = build(site);
    const untouched = (c: Chunked) => panels(c).filter((p) => !p.front || p.y! > 0);
    const control = untouched(original.facade!);
    expect(control.some((p) => !p.front)).toBe(true);
    expect(control.some((p) => p.front)).toBe(true);
    expect(untouched(selected.facade!)).toEqual(control);
    expect(panels(original.facade!)[0]!.span).not.toBe(panels(selected.facade!)[0]!.span);
  }
});
test("the square keeps the narrow arch and blue shutter between two separately signed shops", () => {
  const { facade, solid } = build(square);
  const panes = panels(facade!).slice(0, 6);
  expect(panes.map((p) => p.type)).toEqual([4, 12, 6, 5, 12, 4]);
  expect(panes[2]!.arch!).toBeGreaterThan(0);
  expect(details(solid!).signs).toEqual([24, 22]);
});
test("the red canopy projects only inside the sewing frontage below the first floor", () => {
  const model = build(corner);
  const { signs, cloth } = details(model.solid!);
  const front = panels(model.facade!);
  expect(front.slice(0, 2).map((p) => p.type)).toEqual([4, 12]);
  expect(signs).toEqual([2]);
  expect(cloth).toHaveLength(16);
  const [, x, z, bx, bz] = corner;
  const length = Math.hypot(bx - x, bz - z);
  let projection = 0;
  for (const [a, y, b] of cloth) {
    const u = ((a - x) * (bx - x) + (b - z) * (bz - z)) / length;
    expect(u).toBeGreaterThan(0);
    expect(u).toBeLessThan(length);
    expect(y).toBeGreaterThan(2.1);
    expect(y).toBeLessThan(front[0]!.top);
    projection = Math.max(projection, ((b - z) * (bx - x) - (a - x) * (bz - z)) / length);
  }
  expect(projection).toBeGreaterThan(0.45);
  const low = build(corner, 0, 2.68);
  expect(panels(low.facade!)[1]!.type).toBe(12);
  expect(details(low.solid!).cloth).toEqual([]);
});
