// The whole map in simple shapes, for what lies beyond the loaded cells: far.bin (ground every 20 m, buildings as
// volumes, the tallest trees) and far.webp (orthophoto, 5 m per pixel). Buildings and trees come from the cells that
// are in the map's folder, so run it after them. The layout of far.bin is in apps/web/src/shared/world/far/build.ts. `bun tools/world/stages/geometry/far.ts`
import { existsSync } from "node:fs";
import { rename } from "node:fs/promises";
import { fromUrl } from "geotiff";
import sharp from "sharp";
import { ShapeUtils, Vector2 } from "three";
import {
  type BuildingsFile,
  CELL,
  cellAt,
  cellCentre,
  type CellId,
  type CellsFile,
  HALF,
  ORIGIN,
  TREE_SPECIES,
  type PropsFile,
  readTerrain,
  type Ring,
  sampleTerrain,
  type Terrain,
} from "@arraona/shared";
import { styleFor } from "@arraona/engine";
import type { FarHeader } from "../../../../apps/web/src/shared/world/far/build";
import { type Polygon, signedArea } from "../../lib/buildings/geom";
import { CACHE, MAP } from "../../lib/cell";
import { download } from "../../lib/streets/sources/fetch";
import { offset, polygonsOf, unionOf } from "../../lib/streets/region";

/** Map coordinates, on the borders of cells: every cell of the municipality and two kilometres around them. */
const AREA = { x0: -7500, z0: -7500, x1: 6500, z1: 7500 };
const STEP = 20;
/** Metres per pixel of the photograph, and pixels of the side of one request. */
const PHOTO = { scale: 5, tile: 500 };
const DTM_URL =
  "https://datacloud.icgc.cat/datacloud/model-elevacions-terreny/tif_unzip/model-elevacions-terreny-lidar-catalunya-50cm-2021-2023.tif";
const TREES = 1500;
/** Positions are whole steps of this, metres. */
const UNIT = 0.05;

/** From fine to coarse: the first that stays below the limit of triangles is taken. */
const LIMIT = 26_000;
const DETAIL = [
  { height: 2, colour: 40, area: 25, tolerance: 0.6 },
  { height: 3, colour: 56, area: 30, tolerance: 1 },
  { height: 3, colour: 80, area: 40, tolerance: 1.4 },
  { height: 4, colour: 110, area: 50, tolerance: 1.8 },
  { height: 5, colour: 256, area: 60, tolerance: 2.2 },
  { height: 7, colour: 256, area: 90, tolerance: 3 },
];

interface Volume extends Polygon {
  foot: number;
  top: number;
  wall: number;
  roof: number;
}
interface Shapes {
  /** 12 bytes per vertex: x, y, z and wall as Int16, then r, g, b and a spare byte. */
  vertices: Uint8Array;
  count: number;
  indices: number[];
}

const { cells }: CellsFile = await Bun.file(`${MAP}/cells.json`).json();
const columns = (AREA.x1 - AREA.x0) / STEP + 1;
const rows = (AREA.z1 - AREA.z0) / STEP + 1;

const terrains = new Map<CellId, Terrain>();
for (const { id } of cells)
  terrains.set(id, readTerrain(await Bun.file(`${MAP}/cells/${id}/terrain.bin`).arrayBuffer()));
const heights = await loadHeights();
for (let r = 0; r < rows; r++)
  for (let c = 0; c < columns; c++) {
    const [x, z] = [AREA.x0 + c * STEP, AREA.z0 + r * STEP];
    const id = cellAt(x, z);
    const own = terrains.get(id);
    if (own) heights[r * columns + c] = sampleTerrain(own, x - cellCentre(id).x, z - cellCentre(id).z);
  }

const pieces: { id: CellId; shapes: Shapes; trees: Uint8Array; treeCount: number }[] = [];
for (const { id } of cells) {
  const { parts }: BuildingsFile = await Bun.file(`${MAP}/cells/${id}/buildings.json`).json();
  const { trees }: PropsFile = await Bun.file(`${MAP}/cells/${id}/props.json`).json();
  let shapes: Shapes | undefined;
  let level = 0;
  for (; level < DETAIL.length; level++) {
    shapes = shapesOf(volumesOf(parts, DETAIL[level]!));
    if (shapes.indices.length / 3 <= LIMIT) break;
  }
  const tallest = trees.toSorted((a, b) => b.height - a.height).slice(0, TREES);
  pieces.push({ id, shapes: shapes!, trees: treeBytes(tallest), treeCount: tallest.length });
  console.log(
    `${id}: ${parts.length} parts, ${shapes!.indices.length / 3} triangles at level ${level}, ${tallest.length} trees`,
  );
}

await write();
await photograph();

async function loadHeights(): Promise<Float32Array> {
  const path = `${CACHE}/far-dtm-${AREA.x0}_${AREA.z0}_${AREA.x1}_${AREA.z1}.bin`;
  if (!existsSync(path)) {
    const half = STEP / 2;
    const raster = await (
      await fromUrl(DTM_URL)
    ).readRasters({
      bbox: [
        ORIGIN.e + AREA.x0 - half,
        ORIGIN.n - AREA.z1 - half,
        ORIGIN.e + AREA.x1 + half,
        ORIGIN.n - AREA.z0 + half,
      ],
      width: columns,
      height: rows,
      samples: [0],
      interleave: true,
      resampleMethod: "nearest",
    });
    await Bun.write(`${path}.tmp`, new Uint8Array(Float32Array.from(raster as ArrayLike<number>).buffer));
    await rename(`${path}.tmp`, path);
  }
  const data = new Float32Array(await Bun.file(path).arrayBuffer());
  let last = 0;
  // Where the survey has nothing, the ground goes on as it was.
  return data.map((v) => (last = v > -100 && v < 4000 ? v - ORIGIN.alt : last));
}

/** Neighbours of the same height and roof colour become one volume; their outline loses what nobody sees from afar. */
function volumesOf(parts: BuildingsFile["parts"], detail: (typeof DETAIL)[number]): Volume[] {
  const groups = new Map<string, BuildingsFile["parts"]>();
  for (const p of parts) {
    const top = (p.y1 + p.roof.ridgeY) / 2;
    const colour = Number.parseInt(p.roof.color.slice(1), 16);
    const key = [Math.round(top / detail.height), ...channels(colour).map((v) => Math.floor(v / detail.colour))].join();
    const group = groups.get(key);
    if (group) group.push(p);
    else groups.set(key, [p]);
  }
  const volumes: Volume[] = [];
  for (const group of groups.values()) {
    const area = (p: Polygon) => Math.abs(signedArea(p.ring));
    const whole = group.reduce((sum, p) => sum + area(p), 0) || 1;
    const mean = (of: (p: BuildingsFile["parts"][number]) => number) =>
      group.reduce((sum, p) => sum + of(p) * area(p), 0) / whole;
    const [r, g, b] = [0, 1, 2].map((k) =>
      Math.round(mean((p) => channels(Number.parseInt(p.roof.color.slice(1), 16))[k]!)),
    );
    const largest = group.reduce((a, p) => (area(p) > area(a) ? p : a));
    // The style keeps its colours for the graphics card, red in the lowest byte.
    const packed = styleFor(largest, largest.floors).wall;
    const wall = ((packed & 255) << 16) | (packed & 0xff00) | ((packed >> 16) & 255);
    // Grown and shrunk again: the joints between neighbours close.
    const joined = offset(offset(unionOf(group), 0.3, false), -0.3, false);
    for (const { ring, holes } of polygonsOf(joined)) {
      if (Math.abs(signedArea(ring)) < detail.area) continue;
      const outline = turned(simplified(ring, detail.tolerance), -1);
      if (outline.length < 6) continue;
      const yards = holes
        .filter((h) => Math.abs(signedArea(h)) > 2 * detail.area)
        .map((h) => turned(simplified(h, detail.tolerance), 1));
      const foot = Math.min(...group.map((p) => p.y0));
      volumes.push({
        ring: outline,
        holes: yards.filter((h) => h.length >= 6),
        foot,
        top: mean((p) => (p.y1 + p.roof.ridgeY) / 2),
        wall,
        roof: (r! << 16) | (g! << 8) | b!,
      });
    }
  }
  return volumes;
}

function channels(rgb: number): [r: number, g: number, b: number] {
  return [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
}

function turned(r: Ring, sign: 1 | -1): Ring {
  if (Math.sign(signedArea(r)) === sign) return r;
  const out: Ring = [];
  for (let i = r.length - 2; i >= 0; i -= 2) out.push(r[i]!, r[i + 1]!);
  return out;
}

/** Drops the corner that changes the outline least, again and again, while that is less than the tolerance in metres. */
function simplified(ring: Ring, tolerance: number): Ring {
  const p = Array.from({ length: ring.length / 2 }, (_, i): [number, number] => [ring[2 * i]!, ring[2 * i + 1]!]);
  const off = (i: number) => {
    const [a, b, c] = [p[(i + p.length - 1) % p.length]!, p[i]!, p[(i + 1) % p.length]!];
    return (
      Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) /
      (Math.hypot(c[0] - a[0], c[1] - a[1]) || 1e-6)
    );
  };
  while (p.length > 3) {
    let least = 0;
    for (let i = 1; i < p.length; i++) if (off(i) < off(least)) least = i;
    if (off(least) > tolerance) break;
    p.splice(least, 1);
  }
  return p.flat();
}

function shapesOf(volumes: Volume[]): Shapes {
  // Height of the volume at every metre of the cell, so that walls inside a block are left out.
  const tops = new Float32Array(CELL * CELL).fill(-Infinity);
  for (const v of volumes) eachMetre(v, (i) => (tops[i] = Math.max(tops[i]!, v.top)));
  const topAt = (x: number, z: number) => {
    const [c, r] = [Math.floor(x + HALF), Math.floor(z + HALF)];
    return c < 0 || r < 0 || c >= CELL || r >= CELL ? -Infinity : tops[r * CELL + c]!;
  };
  const shorts: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const put = (x: number, y: number, z: number, wall: number, colour: number) => {
    shorts.push(Math.round(x / UNIT), Math.round(y / UNIT), Math.round(z / UNIT), wall);
    colours.push(colour);
    return colours.length - 1;
  };
  let walls = 0;
  for (const v of volumes) {
    const rings = [v.ring, ...v.holes];
    for (const ring of rings)
      for (let i = 0; i < ring.length; i += 2) {
        const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[(i + 2) % ring.length]!, ring[(i + 3) % ring.length]!];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 0.2) continue;
        // The building is on the left of the line, the open air 1.5 m to its right.
        const [ox, oz] = [((bz - az) / length) * 1.5, (-(bx - ax) / length) * 1.5];
        const beside = Math.min(...[0.2, 0.5, 0.8].map((t) => topAt(ax + (bx - ax) * t + ox, az + (bz - az) * t + oz)));
        if (beside > v.top - 0.6) continue;
        const foot = Math.max(v.foot, beside - 0.5);
        const wall = walls++ % 32767;
        const first = put(bx, foot, bz, wall, v.wall);
        put(ax, foot, az, wall, v.wall);
        put(ax, v.top, az, wall, v.wall);
        put(bx, v.top, bz, wall, v.wall);
        indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
    const points = rings.map((ring) =>
      Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[2 * i]!, ring[2 * i + 1]!)),
    );
    const flat = points.flat();
    const first = colours.length;
    for (const { x, y } of flat) put(x, v.top, y, -1, v.roof);
    for (const [a, b, c] of ShapeUtils.triangulateShape(points[0]!, points.slice(1)) as [number, number, number][]) {
      const [p, q, r] = [flat[a]!, flat[b]!, flat[c]!];
      const up = (q.y - p.y) * (r.x - p.x) - (q.x - p.x) * (r.y - p.y) > 0;
      indices.push(first + a, first + (up ? b : c), first + (up ? c : b));
    }
  }
  const vertices = new Uint8Array(colours.length * 12);
  const view = new DataView(vertices.buffer);
  colours.forEach((colour, i) => {
    for (let k = 0; k < 4; k++) view.setInt16(i * 12 + 2 * k, shorts[4 * i + k]!, true);
    vertices.set(channels(colour), i * 12 + 8);
  });
  return { vertices, count: colours.length, indices };
}

/** The square metres of the cell whose middle is inside a shape, by their index row by row. */
function eachMetre({ ring, holes }: Polygon, visit: (index: number) => void): void {
  const zs = ring.filter((_, i) => i % 2 === 1);
  const last = Math.min(CELL - 1, Math.ceil(Math.max(...zs) + HALF));
  for (let row = Math.max(0, Math.floor(Math.min(...zs) + HALF)); row <= last; row++) {
    const z = row + 0.5 - HALF;
    const cuts: number[] = [];
    for (const r of [ring, ...holes])
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const [az, bz] = [r[j + 1]!, r[i + 1]!];
        if (az > z !== bz > z) cuts.push(r[j]! + ((r[i]! - r[j]!) * (z - az)) / (bz - az) + HALF);
      }
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2)
      for (let c = Math.max(0, Math.ceil(cuts[k]! - 0.5)); c <= Math.min(CELL - 1, cuts[k + 1]! - 0.5); c++)
        visit(row * CELL + c);
  }
}

function treeBytes(trees: PropsFile["trees"]): Uint8Array {
  const out = new Uint8Array(trees.length * 16);
  const view = new DataView(out.buffer);
  trees.forEach((t, i) => {
    view.setInt32(i * 16, Math.round(t.x * 100), true);
    view.setInt32(i * 16 + 4, Math.round(t.z * 100), true);
    view.setUint16(i * 16 + 8, Math.round(t.height * 100), true);
    view.setUint16(i * 16 + 10, Math.round(t.crown * 100), true);
    view.setUint8(i * 16 + 12, TREE_SPECIES.indexOf(t.species));
  });
  return out;
}

async function write(): Promise<void> {
  const header: FarHeader = {
    terrain: { offset: 0, x0: AREA.x0, z0: AREA.z0, step: STEP, columns, rows },
    cells: pieces.map(({ id, shapes, treeCount }) => ({
      id,
      positions: 0,
      vertices: shapes.count,
      indices: 0,
      count: shapes.indices.length,
      trees: 0,
      treeCount,
    })),
  };
  const sections = [
    heights,
    ...pieces.flatMap((p) => [p.shapes.vertices, Uint32Array.from(p.shapes.indices), p.trees]),
  ];
  // Room for the offsets, which are still to be written into it.
  const room = Math.ceil((JSON.stringify(header).length + sections.length * 10) / 4) * 4;
  let at = 4 + room;
  const place = (data: ArrayBufferView) => {
    const from = at;
    at += data.byteLength;
    return from;
  };
  header.terrain.offset = place(heights);
  header.cells.forEach((cell, k) => {
    cell.positions = place(sections[1 + 3 * k]!);
    cell.indices = place(sections[2 + 3 * k]!);
    cell.trees = place(sections[3 + 3 * k]!);
  });
  const file = new Uint8Array(at);
  new DataView(file.buffer).setUint32(0, room, true);
  file.set(new TextEncoder().encode(JSON.stringify(header).padEnd(room)), 4);
  let next = 4 + room;
  for (const s of sections) {
    file.set(new Uint8Array(s.buffer, s.byteOffset, s.byteLength), next);
    next += s.byteLength;
  }
  await Bun.write(`${MAP}/far.bin.tmp`, file);
  await rename(`${MAP}/far.bin.tmp`, `${MAP}/far.bin`);
  const triangles = header.cells.reduce((sum, c) => sum + c.count / 3, 0);
  console.log(`far.bin: ${(at / 1e6).toFixed(1)} MB, ${triangles} triangles in ${cells.length} cells`);
}

async function photograph(): Promise<void> {
  const [width, height] = [(AREA.x1 - AREA.x0) / PHOTO.scale, (AREA.z1 - AREA.z0) / PHOTO.scale];
  const side = PHOTO.tile * PHOTO.scale;
  const tiles: { input: string; left: number; top: number }[] = [];
  for (let top = 0; top < height; top += PHOTO.tile)
    for (let left = 0; left < width; left += PHOTO.tile) {
      const [e, n] = [ORIGIN.e + AREA.x0 + left * PHOTO.scale, ORIGIN.n - AREA.z0 - top * PHOTO.scale - side];
      const input = await download(
        `${CACHE}/far-photo/${e}_${n}.jpg`,
        "https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms?service=WMS&version=1.1.1&request=GetMap" +
          `&layers=ortofoto_color_vigent&styles=&srs=EPSG:25831&format=image/jpeg&width=${PHOTO.tile}&height=${PHOTO.tile}` +
          `&bbox=${e},${n},${e + side},${n + side}`,
      );
      tiles.push({ input, left, top });
    }
  // The last column hangs over the edge: put together first, cut afterwards.
  const [w, h] = [Math.ceil(width / PHOTO.tile) * PHOTO.tile, Math.ceil(height / PHOTO.tile) * PHOTO.tile];
  const sheet = await sharp({ create: { width: w, height: h, channels: 3, background: "#808070" } })
    .composite(tiles)
    .png()
    .toBuffer();
  await sharp(sheet).extract({ left: 0, top: 0, width, height }).webp({ quality: 78 }).toFile(`${MAP}/far.webp.tmp`);
  await rename(`${MAP}/far.webp.tmp`, `${MAP}/far.webp`);
  console.log(`far.webp: ${width} x ${height}, ${(Bun.file(`${MAP}/far.webp`).size / 1e6).toFixed(1)} MB`);
}
