// Ground, surface heights and trees from the ICGC 2021-2023 LiDAR survey (CC BY 4.0).
//   bun tools/world/stages/geometry/terrain.ts [cell]
// Writes the cell and its margin to data/cache/cells/<cell>/:
//   terrain-raw.bin    local y, 1 m grid, survey noise and kerbs removed; tools/world/stages/geometry/join.ts closes its pits and publishes
//                      it as terrain.bin
//   dtm05.bin          bare-earth altitude as surveyed, 0.5 m
//   ndsm05.bin         highest roof altitude, then highest vegetation altitude, 0.5 m, NaN = none
//   trees.json         [{ x, z, height, crown }]
import { existsSync } from "node:fs";
import { mkdir, open, rename, stat } from "node:fs/promises";
import { fromUrl } from "geotiff";
import { createLazPerf, type LazPerf } from "laz-perf";
import { TERRAIN_N } from "@arraona/shared";
import { CACHE, CELL_CACHE, ORIGIN, REACH } from "../../lib/cell";
import { RAW_GROUND } from "../../lib/ground";
import { readPoints, sheetName, sheetPath } from "../../lib/lidar";

const DATACLOUD = "https://datacloud.icgc.cat/datacloud";
const DTM_URL = `${DATACLOUD}/model-elevacions-terreny/tif_unzip/model-elevacions-terreny-lidar-catalunya-50cm-2021-2023.tif`;

const STEP = 0.5;
const N = (2 * REACH) / STEP + 1;
const WEST = ORIGIN.e - REACH;
const NORTH = ORIGIN.n + REACH;

/** Raster read around the nodes, metres. */
const FRAME = 20;
const PAD = FRAME / STEP;
/** The source raster is pixel-is-area: pixel centres sit a quarter metre off our half-metre nodes. */
const W = N - 1 + 2 * PAD;

const ROOF = 6;
const ROOF_FURNITURE = 77;
const LOW_VEGETATION = 3;
const HIGH_VEGETATION = 5;
/** Nodes across a sheet of LiDAR: its square kilometre and a metre around it. */
const SHEET_RIM = 1;
const SHEET_N = (1000 + 2 * SHEET_RIM) / STEP + 1;

interface DetectedTree {
  x: number;
  z: number;
  height: number;
  crown: number;
}

async function writeAtomic(path: string, data: Float32Array | string) {
  await Bun.write(
    `${path}.tmp`,
    typeof data === "string" ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
  );
  await rename(`${path}.tmp`, path);
}

/** Resumable download: an interrupted transfer continues from its `.part` file. */
async function download(url: string, path: string) {
  if (existsSync(path)) return;
  const part = `${path}.part`;
  for (let attempt = 1; ; attempt++) {
    try {
      const have = existsSync(part) ? (await stat(part)).size : 0;
      const res = await fetch(url, have ? { headers: { Range: `bytes=${have}-` } } : {});
      // 416: the part file already holds every byte.
      if (res.status !== 416) {
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const file = await open(part, res.status === 206 ? "a" : "w");
        try {
          const reader = res.body.getReader();
          for (let next = await reader.read(); !next.done; next = await reader.read()) await file.writeFile(next.value);
        } finally {
          await file.close();
        }
        const start = res.status === 206 ? have : 0;
        const expected = start + Number(res.headers.get("content-length"));
        const size = (await stat(part)).size;
        if (size !== expected) throw new Error(`got ${size} of ${expected} bytes`);
      }
      await rename(part, path);
      return;
    } catch (error) {
      if (attempt === 5) throw new Error(`${url}: ${error instanceof Error ? error.message : String(error)}`);
      await Bun.sleep(attempt * 2000);
    }
  }
}

/** The W x W window of the Catalonia raster around the cell, fetched by HTTP range. */
async function loadDtmWindow(): Promise<{ data: Float32Array; nodata: number }> {
  const path = `${CELL_CACHE}/dtm-icgc-50cm-window.bin`;
  if (!existsSync(path)) {
    const image = await (await fromUrl(DTM_URL)).getImage();
    const [ox, oy] = image.getOrigin() as [number, number];
    const [rx, ry] = image.getResolution() as [number, number];
    if (rx !== STEP || ry !== -STEP || !image.pixelIsArea()) throw new Error(`Unexpected raster grid ${rx} x ${ry}`);
    const left = (WEST - FRAME - ox) / STEP;
    const top = (oy - NORTH - FRAME) / STEP;
    if (!Number.isInteger(left) || !Number.isInteger(top))
      throw new Error("Raster is not aligned to the half-metre grid");
    const raster = await image.readRasters({ window: [left, top, left + W, top + W], samples: [0], interleave: true });
    await writeAtomic(path, Float32Array.from(raster as ArrayLike<number>));
  }
  const data = new Float32Array(await Bun.file(path).arrayBuffer());
  if (data.length !== W * W)
    throw new Error(`${path} has ${data.length} cells, expected ${W * W}. Delete it and retry.`);
  let nodata = 0;
  for (let i = 0; i < data.length; i++) {
    if (!(data[i]! > -100)) {
      data[i] = NaN;
      nodata++;
    }
  }
  return { data, nodata };
}

/** Grows valid ground into the holes, one ring at a time. */
function fillNodata(t: Float32Array) {
  let holes: number[] = [];
  for (let i = 0; i < t.length; i++) if (Number.isNaN(t[i]!)) holes.push(i);
  while (holes.length) {
    const filled: [number, number][] = [];
    const rest: number[] = [];
    for (const i of holes) {
      const c = i % W;
      const r = (i - c) / W;
      let sum = 0;
      let count = 0;
      for (let y = Math.max(0, r - 1); y <= Math.min(W - 1, r + 1); y++) {
        for (let x = Math.max(0, c - 1); x <= Math.min(W - 1, c + 1); x++) {
          const v = t[y * W + x]!;
          if (!Number.isNaN(v)) {
            sum += v;
            count++;
          }
        }
      }
      if (count) filled.push([i, sum / count]);
      else rest.push(i);
    }
    if (!filled.length) throw new Error("The terrain window is entirely nodata");
    for (const [i, v] of filled) t[i] = v;
    holes = rest;
  }
}

/**
 * Replaces lone pits and peaks (up to four cells) by the median of their 5 x 5 neighbourhood. Slopes, retaining walls
 * and car park ramps, corners included, have more neighbours at their own height and pass through untouched.
 */
function despike(t: Float32Array): number {
  const LIMIT = 0.5;
  const source = t.slice();
  const window = new Float32Array(25);
  let replaced = 0;
  for (let r = 2; r < W - 2; r++) {
    for (let c = 2; c < W - 2; c++) {
      let k = 0;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) window[k++] = source[(r + y) * W + c + x]!;
      window.sort();
      const median = window[12]!;
      const own = source[r * W + c]!;
      if (Math.abs(own - median) <= LIMIT) continue;
      let support = 0;
      for (const v of window) if (Math.abs(v - own) < LIMIT) support++;
      if (support > 4) continue;
      t[r * W + c] = median;
      replaced++;
    }
  }
  return replaced;
}

/** Pixel centres to nodes: each node is the shared corner of four pixels. */
function toNodes(t: Float32Array): Float32Array {
  const out = new Float32Array(N * N);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const i = (r + PAD - 1) * W + c + PAD - 1;
      out[r * N + c] = (t[i]! + t[i + 1]! + t[i + W]! + t[i + W + 1]!) / 4;
    }
  }
  return out;
}

/**
 * The 1 m playable ground, in local y. The survey carries a few centimetres of noise, kerbs and leftovers of parked
 * cars, which a road surface does not have: every node becomes the height of a plane fitted to the ground around it.
 * The fit is reweighted by residual, so it follows slopes and stops at retaining walls and ramp edges, and it ignores
 * the ground interpolated under buildings wherever there is open ground to look at.
 */
function fitGround(ground: Float32Array, roof: Float32Array): Float32Array {
  const M = TERRAIN_N;
  const SIGMA = 3.5;
  const REACH = 9;
  /** Residual tolerance per iteration, metres. Well above a kerb, well below a wall. */
  const TOLERANCE = [0.45, 0.3, 0.25, 0.25];
  const stride = 1 / STEP;
  let source = new Float32Array(M * M);
  const open = new Float32Array(M * M);
  for (let r = 0; r < M; r++) {
    for (let c = 0; c < M; c++) {
      const node = r * stride * N + c * stride;
      source[r * M + c] = ground[node]! - ORIGIN.alt;
      open[r * M + c] = roof[node]! - ground[node]! > 2 ? 0.02 : 1;
    }
  }
  const spatial = Float32Array.from({ length: REACH + 1 }, (_, d) => Math.exp(-(d * d) / (2 * SIGMA * SIGMA)));

  // The second pass evens out the seams where neighbouring fits settled on different points.
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(M * M);
    for (let r = 0; r < M; r++) {
      const r0 = Math.max(0, r - REACH);
      const r1 = Math.min(M - 1, r + REACH);
      for (let c = 0; c < M; c++) {
        const c0 = Math.max(0, c - REACH);
        const c1 = Math.min(M - 1, c + REACH);
        let h = source[r * M + c]!;
        let gx = 0;
        let gz = 0;
        for (const tolerance of TOLERANCE) {
          const k = 1 / (tolerance * tolerance);
          let s = 0;
          let sx = 0;
          let sz = 0;
          let sxx = 0;
          let szz = 0;
          let sxz = 0;
          let sy = 0;
          let sxy = 0;
          let szy = 0;
          for (let y = r0; y <= r1; y++) {
            const z = y - r;
            const wz = spatial[Math.abs(z)]!;
            const expected = h + gz * z;
            for (let j = c0; j <= c1; j++) {
              const x = j - c;
              const v = source[y * M + j]!;
              const e = v - expected - gx * x;
              const fall = 1 + e * e * k;
              const w = (wz * spatial[Math.abs(x)]! * open[y * M + j]!) / (fall * fall * fall);
              s += w;
              sx += w * x;
              sz += w * z;
              sxx += w * x * x;
              szz += w * z * z;
              sxz += w * x * z;
              sy += w * v;
              sxy += w * x * v;
              szy += w * z * v;
            }
          }
          const mx = sx / s;
          const mz = sz / s;
          const my = sy / s;
          const xx = sxx / s - mx * mx;
          const zz = szz / s - mz * mz;
          const xz = sxz / s - mx * mz;
          const xy = sxy / s - mx * my;
          const zy = szy / s - mz * my;
          const det = xx * zz - xz * xz;
          gx = det > 1e-3 ? (xy * zz - zy * xz) / det : 0;
          gz = det > 1e-3 ? (zy * xx - xy * xz) / det : 0;
          h = my - gx * mx - gz * mz;
        }
        out[r * M + c] = h;
      }
    }
    source = out;
  }
  return source;
}

interface Surface {
  roof: Float32Array;
  vegetation: Float32Array;
  furniture: Uint8Array;
}

/**
 * Highest roof and vegetation of a sheet at every node. Reading the points of a sheet takes half a minute and up to six
 * cells need the same one, so the result is kept.
 */
async function sheetSurface(laz: LazPerf, eastKm: number, northKm: number): Promise<Surface> {
  const size = SHEET_N * SHEET_N;
  const path = `${CACHE}/lidar-surface/${eastKm}_${northKm}.bin`;
  const cached = Bun.file(path);
  const data = (await cached.exists()) ? await cached.arrayBuffer() : new ArrayBuffer(9 * size);
  if (data.byteLength !== 9 * size)
    throw new Error(`${path} has ${data.byteLength} bytes, expected ${9 * size}. Delete it and retry.`);
  const surface = {
    roof: new Float32Array(data, 0, size),
    vegetation: new Float32Array(data, 4 * size, size),
    furniture: new Uint8Array(data, 8 * size),
  };
  if (await cached.exists()) return surface;
  surface.roof.fill(NaN);
  surface.vegetation.fill(NaN);
  const west = eastKm * 1000 - SHEET_RIM;
  const north = (northKm + 1) * 1000 + SHEET_RIM;
  readPoints(laz, new Uint8Array(await Bun.file(sheetPath(eastKm, northKm)).arrayBuffer()), (e, n, altitude, kind) => {
    const c = Math.round((e - west) / STEP);
    const r = Math.round((north - n) / STEP);
    if (c < 0 || r < 0 || c >= SHEET_N || r >= SHEET_N) return;
    const i = r * SHEET_N + c;
    if (kind === ROOF_FURNITURE) surface.furniture[i] = 1;
    const grid =
      kind === ROOF ? surface.roof : kind >= LOW_VEGETATION && kind <= HIGH_VEGETATION ? surface.vegetation : null;
    if (grid && !(grid[i]! >= altitude)) grid[i] = altitude;
  });
  await mkdir(`${CACHE}/lidar-surface`, { recursive: true });
  const part = `${path}.${process.pid}.tmp`;
  await Bun.write(part, data);
  await rename(part, path);
  return surface;
}

async function loadSurface(): Promise<Surface> {
  const sheets: [eastKm: number, northKm: number][] = [];
  const downloads: Promise<void>[] = [];
  await mkdir(`${CACHE}/lidar`, { recursive: true });
  for (let n = Math.floor((NORTH - 2 * REACH) / 1000); n * 1000 < NORTH; n++) {
    for (let e = Math.floor(WEST / 1000); e * 1000 < WEST + 2 * REACH; e++) {
      const folder = `full10km${Math.floor(e / 10)}${String(Math.floor(n / 10)).slice(1)}`;
      sheets.push([e, n]);
      downloads.push(
        download(`${DATACLOUD}/lidar-territorial/laz_unzip/${folder}/${sheetName(e, n)}`, sheetPath(e, n)),
      );
    }
  }
  await Promise.all(downloads);

  const surface: Surface = {
    roof: new Float32Array(N * N).fill(NaN),
    vegetation: new Float32Array(N * N).fill(NaN),
    furniture: new Uint8Array(N * N),
  };
  const laz = await createLazPerf();
  for (const [e, n] of sheets) {
    const sheet = await sheetSurface(laz, e, n);
    const left = (e * 1000 - SHEET_RIM - WEST) / STEP;
    const top = (NORTH - (n + 1) * 1000 - SHEET_RIM) / STEP;
    for (let r = Math.max(0, -top); r < SHEET_N && r + top < N; r++)
      for (let c = Math.max(0, -left); c < SHEET_N && c + left < N; c++) {
        const [from, to] = [r * SHEET_N + c, (r + top) * N + c + left];
        // NaN means none, and compares as false.
        if (!(surface.roof[to]! >= sheet.roof[from]!) && !Number.isNaN(sheet.roof[from]!))
          surface.roof[to] = sheet.roof[from]!;
        if (!(surface.vegetation[to]! >= sheet.vegetation[from]!) && !Number.isNaN(sheet.vegetation[from]!))
          surface.vegetation[to] = sheet.vegetation[from]!;
        if (sheet.furniture[from]) surface.furniture[to] = 1;
      }
  }
  return surface;
}

/** Separable Gaussian; cells outside the grid count as bare ground. */
function smooth(src: Float32Array, sigmaCells: number): Float32Array {
  const radius = Math.ceil(sigmaCells * 2.5);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) =>
    Math.exp(-((i - radius) ** 2) / (2 * sigmaCells ** 2)),
  );
  const total = kernel.reduce((a, b) => a + b, 0);
  const pass = (from: Float32Array, stride: number, across: number) => {
    const to = new Float32Array(from.length);
    for (let a = 0; a < N; a++) {
      for (let b = 0; b < N; b++) {
        let sum = 0;
        for (let k = Math.max(-radius, -b); k <= Math.min(radius, N - 1 - b); k++) {
          sum += from[a * across + (b + k) * stride]! * kernel[k + radius]!;
        }
        to[a * across + b * stride] = sum / total;
      }
    }
    return to;
  };
  return pass(pass(src, 1, N), N, 1);
}

const MIN_TREE = 3;
/** Two tops closer than this, with a shallower dip between them than MERGE_DIP, are one crown. */
const MERGE_DISTANCE = 4;
const MERGE_DIP = 0.6;
const MAX_CROWN = 9;

function detectTrees(ground: Float32Array, { roof, vegetation, furniture }: Surface) {
  const size = N * N;
  const canopy = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const h = vegetation[i]! - ground[i]!;
    if (h > 1.5) canopy[i] = h;
  }
  // The scan leaves pinholes in dense crowns.
  const filled = canopy.slice();
  for (let r = 1; r < N - 1; r++) {
    for (let c = 1; c < N - 1; c++) {
      const i = r * N + c;
      if (canopy[i]) continue;
      let sum = 0;
      let count = 0;
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          const h = canopy[i + y * N + x]!;
          if (h) {
            sum += h;
            count++;
          }
        }
      }
      if (count >= 4) filled[i] = sum / count;
    }
  }
  const surface = smooth(filled, 1.5);

  // Watershed: flood from the highest cell down. A cell with no flooded neighbour starts a crown, any other joins its
  // highest neighbour; where two crowns meet over a shallow dip the lower one is absorbed.
  const order: number[] = [];
  for (let i = 0; i < size; i++) if (filled[i]! > 0 && surface[i]! > 1.5) order.push(i);
  order.sort((a, b) => surface[b]! - surface[a]! || a - b);
  const label = new Int32Array(size).fill(-1);
  const parent: number[] = [];
  const peak: number[] = [];
  const find = (k: number) => {
    while (parent[k] !== k) k = parent[k] = parent[parent[k]!]!;
    return k;
  };
  const distance = (a: number, b: number) =>
    Math.hypot((a % N) - (b % N), Math.floor(a / N) - Math.floor(b / N)) * STEP;

  for (const i of order) {
    const c = i % N;
    const r = (i - c) / N;
    let best = -1;
    for (let y = Math.max(0, r - 1); y <= Math.min(N - 1, r + 1); y++) {
      for (let x = Math.max(0, c - 1); x <= Math.min(N - 1, c + 1); x++) {
        const j = y * N + x;
        if (label[j]! >= 0 && (best < 0 || surface[j]! > surface[best]!)) best = j;
      }
    }
    if (best < 0) {
      label[i] = parent.length;
      parent.push(parent.length);
      peak.push(i);
      continue;
    }
    const own = find(label[best]!);
    label[i] = own;
    for (let y = Math.max(0, r - 1); y <= Math.min(N - 1, r + 1); y++) {
      for (let x = Math.max(0, c - 1); x <= Math.min(N - 1, c + 1); x++) {
        const j = y * N + x;
        if (label[j]! < 0) continue;
        const a = find(label[i]!);
        const b = find(label[j]!);
        if (a === b) continue;
        const [high, low] = surface[peak[a]!]! >= surface[peak[b]!]! ? [a, b] : [b, a];
        if (surface[peak[low]!]! - surface[i]! < MERGE_DIP && distance(peak[a]!, peak[b]!) < MERGE_DISTANCE)
          parent[low] = high;
      }
    }
  }

  /** Share of the cells around `i` that are covered by a building. */
  const roofShare = (i: number, reach: number) => {
    const c = i % N;
    const r = (i - c) / N;
    let covered = 0;
    let cells = 0;
    for (let y = Math.max(0, r - reach); y <= Math.min(N - 1, r + reach); y++) {
      for (let x = Math.max(0, c - reach); x <= Math.min(N - 1, c + reach); x++) {
        const j = y * N + x;
        cells++;
        if (furniture[j] || roof[j]! - ground[j]! > 2) covered++;
      }
    }
    return covered / cells;
  };

  const crowns = new Map<number, number[]>();
  for (const i of order) {
    const k = find(label[i]!);
    const top = peak[k]!;
    // Low skirts are hedges and shrubs around the tree, not its crown.
    if (surface[i]! < surface[top]! * 0.35 || distance(i, top) > MAX_CROWN) continue;
    const cells = crowns.get(k);
    if (cells) cells.push(i);
    else crowns.set(k, [i]);
  }

  const trees: DetectedTree[] = [];
  let roofRejected = 0;
  for (const [k, cells] of crowns) {
    if (surface[peak[k]!]! < MIN_TREE) continue;
    const crown = Math.sqrt((cells.length * STEP * STEP) / Math.PI);
    const heights = cells.map((i) => filled[i]!).sort((a, b) => a - b);
    const height = heights[Math.floor(heights.length * 0.97)]!;
    // Slivers: lamp posts and masts that were classified as vegetation.
    if (crown < 1 || crown < height * 0.08) continue;

    let sx = 0;
    let sz = 0;
    let weight = 0;
    let overRoof = 0;
    let mx = 0;
    let mz = 0;
    let mxx = 0;
    let mzz = 0;
    let mxz = 0;
    for (const i of cells) {
      const w = surface[i]!;
      const c = i % N;
      const r = (i - c) / N;
      sx += w * c;
      sz += w * r;
      weight += w;
      mx += c;
      mz += r;
      mxx += c * c;
      mzz += r * r;
      mxz += c * r;
      if (furniture[i] || roof[i]! - ground[i]! > 2) overRoof++;
    }
    // Awnings, climbers and balcony plants hug a wall and stay small; a real tree has most of its crown in the open.
    if (overRoof / cells.length > (crown < 1.6 ? 0.2 : 0.5)) {
      roofRejected++;
      continue;
    }
    // Crane jibs and cables: the crown is a line. Eigenvalues of the cell covariance give its long and short axes.
    const n = cells.length;
    const vx = mxx / n - (mx / n) ** 2;
    const vz = mzz / n - (mz / n) ** 2;
    const spread = Math.hypot((vx - vz) / 2, mxz / n - (mx * mz) / (n * n));
    if ((vx + vz) / 2 + spread > 9 * ((vx + vz) / 2 - spread)) continue;
    // The crown centroid is the best guess for the trunk unless that lands inside a building.
    let trunk = Math.round(sz / weight) * N + Math.round(sx / weight);
    if (roofShare(trunk, 2) > 0.4) trunk = peak[k]!;
    // As tall and thin as a facade, and next to one: eaves and cornices, not a tree.
    const facade = height > 14 && crown < height * 0.13 && roofShare(trunk, 5) > 0;
    if (facade || roofShare(trunk, 2) > 0.4) {
      roofRejected++;
      continue;
    }
    const round = (v: number) => Math.round(v * 100) / 100;
    trees.push({
      x: (trunk % N) * STEP - REACH,
      z: Math.floor(trunk / N) * STEP - REACH,
      height: round(height),
      crown: round(crown),
    });
  }
  trees.sort((a, b) => a.z - b.z || a.x - b.x);
  return { trees, roofRejected };
}

function largestStep(t: Float32Array, n: number) {
  let max = 0;
  let at = 0;
  let above3 = 0;
  let above1 = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      const d = Math.max(c + 1 < n ? Math.abs(t[i + 1]! - t[i]!) : 0, r + 1 < n ? Math.abs(t[i + n]! - t[i]!) : 0);
      if (d > 1) above1++;
      if (d > 3) above3++;
      if (d > max) {
        max = d;
        at = i;
      }
    }
  }
  return { max, x: (at % n) - REACH, z: Math.floor(at / n) - REACH, above1, above3 };
}

async function main() {
  await mkdir(CELL_CACHE, { recursive: true });

  const { data, nodata } = await loadDtmWindow();
  fillNodata(data);
  const spikes = despike(data);
  const ground = toNodes(data);
  await writeAtomic(`${CELL_CACHE}/dtm05.bin`, ground);

  const surface = await loadSurface();
  const terrain = fitGround(ground, surface.roof);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const y of terrain) {
    min = Math.min(min, y);
    max = Math.max(max, y);
    sum += y;
  }
  await writeAtomic(RAW_GROUND, terrain);
  const step = largestStep(terrain, TERRAIN_N);
  console.log(
    `terrain   local y min ${min.toFixed(2)}  max ${max.toFixed(2)}  mean ${(sum / terrain.length).toFixed(2)}`,
  );
  console.log(
    `          centre altitude ${ground[(N * N - 1) / 2]!.toFixed(2)} m, nodata filled ${nodata}, spikes replaced ${spikes}`,
  );
  console.log(
    `          largest 1 m step ${step.max.toFixed(2)} m at x ${step.x} z ${step.z}; ${step.above1} above 1 m, ${step.above3} above 3 m`,
  );

  const ndsm = new Float32Array(2 * N * N);
  ndsm.set(surface.roof);
  ndsm.set(surface.vegetation, N * N);
  await writeAtomic(`${CELL_CACHE}/ndsm05.bin`, ndsm);

  const { trees, roofRejected } = detectTrees(ground, surface);
  await writeAtomic(`${CELL_CACHE}/trees.json`, JSON.stringify(trees));
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]?.toFixed(1);
  console.log(
    `trees     ${trees.length} (median height ${median(trees.map((t) => t.height))} m, crown ${median(trees.map((t) => t.crown))} m), ${roofRejected} on buildings dropped`,
  );
}

await main();
