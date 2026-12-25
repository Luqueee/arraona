// Rebuilds the Calderon street facades with real relief and photographic wall tiles.
// Inputs are the pristine copies *.orig.*, so the script is deterministic.
//
// Wall textures: ambientCG, CC0 1.0 (https://ambientcg.com/view?id=<ID>):
// Bricks059, PaintedPlaster017, Concrete034, Plaster001.
// Download the 1K-JPG archives and extract them to ACG_DIR/<ID>/.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const models = `${root}static/models/`;
const acg = process.env.ACG_DIR ?? '/tmp/acg';
for (const ext of ['obj', 'png']) {
  const original = `${models}neighborhood.orig.${ext}`;
  if (!existsSync(original)) copyFileSync(`${models}neighborhood.${ext}`, original);
}

const ffmpeg = (args, input) =>
  execFileSync('ffmpeg', ['-loglevel', 'error', ...args], { input, maxBuffer: 1 << 28 });
const decode = (path, size) =>
  ffmpeg(['-i', path, ...(size ? ['-vf', `scale=${size}:${size}:flags=lanczos`] : []), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);

// --- Atlas ------------------------------------------------------------------
const WIDTH = 2048;
const HEIGHT = 4096;
const atlas = decode(`${models}neighborhood.orig.png`);
const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// Atlas layer -> photograph and how much of its own hue survives the wall tint.
const WALLS = {
  10: ['Plaster001', 0.5],
  11: ['PaintedPlaster017', 0.5],
  12: ['Bricks059', 0.35],
  13: ['Bricks059', 0.55],
  14: ['Concrete034', 0.5],
};

for (const [layer, [id, chroma]] of Object.entries(WALLS)) {
  const column = layer % 4;
  const row = Math.floor(layer / 4);
  // Keep the original tile brightness so wall tints read as before.
  let target = 0;
  for (let y = 0; y < 512; y += 4) {
    for (let x = 0; x < 512; x += 4) {
      const i = ((row * 512 + y) * WIDTH + column * 512 + x) * 4;
      target += luminance(atlas[i], atlas[i + 1], atlas[i + 2]);
    }
  }
  target /= 128 * 128;
  let tile = Float32Array.from(decode(`${acg}/${id}/${id}_1K-JPG_Color.jpg`, 512));
  let mean = 0;
  for (let i = 0; i < tile.length; i += 4) mean += luminance(tile[i], tile[i + 1], tile[i + 2]);
  mean /= tile.length / 4;
  for (let i = 0; i < tile.length; i += 4) {
    const grey = luminance(tile[i], tile[i + 1], tile[i + 2]);
    for (let k = 0; k < 3; k++) tile[i + k] = ((grey + (tile[i + k] - grey) * chroma) / mean) * target;
  }
  for (let level = 0, size = 512; level <= 5; level++, size >>= 1) {
    const originX = level === 0 ? 0 : WIDTH - 8 * size;
    const originY = level === 0 ? 0 : 2576;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const out = ((originY + row * size + y) * WIDTH + originX + column * size + x) * 4;
        for (let k = 0; k < 3; k++) atlas[out + k] = Math.max(0, Math.min(255, Math.round(tile[(y * size + x) * 4 + k])));
      }
    }
    const half = size >> 1;
    const next = new Float32Array(half * half * 4);
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        for (let k = 0; k < 4; k++) {
          const at = (dx, dy) => tile[((y * 2 + dy) * size + x * 2 + dx) * 4 + k];
          next[(y * half + x) * 4 + k] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4;
        }
      }
    }
    tile = next;
  }
}
ffmpeg(['-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${WIDTH}x${HEIGHT}`, '-i', '-', `${models}neighborhood.png`], atlas);

// --- Geometry ---------------------------------------------------------------
const positions = [];
const normals = [];
const uvs = [];
const faces = [];
for (const line of readFileSync(`${models}neighborhood.orig.obj`, 'utf8').split('\n')) {
  const parts = line.split(' ');
  if (parts[0] === 'v') positions.push([+parts[1], +parts[2], +parts[3]]);
  else if (parts[0] === 'vn') normals.push([+parts[1], +parts[2], +parts[3]]);
  else if (parts[0] === 'vt') uvs.push([+parts[1], +parts[2]]);
  else if (parts[0] === 'f') faces.push(parts.slice(1, 4).map((s) => +s.split('/')[0] - 1));
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const decodeUV = ([s, t]) => {
  const x = s * 8192;
  const y = (1 - t) * 32;
  return { key: Math.floor(x), layer: Math.floor(y), u: (x - Math.floor(x) - 0.25) * 128, v: (y - Math.floor(y) - 0.25) * 128 };
};

// Group the two triangles of each facade bay by their local->world frame.
const bays = new Map();
const kept = [];
let winding = 0;
for (const face of faces) {
  const [a, b, c] = face.map((i) => decodeUV(uvs[i]));
  const [pa, pb, pc] = face.map((i) => positions[i]);
  const centre = [(pa[0] + pb[0] + pc[0]) / 3, (pa[2] + pb[2] + pc[2]) / 3];
  const det = (b.u - a.u) * (c.v - a.v) - (c.u - a.u) * (b.v - a.v);
  const normal = normals[face[0]];
  if (a.layer < 10 || a.layer > 17 || Math.abs(normal[1]) > 0.2 || Math.abs(det) < 0.5 || Math.hypot(centre[0] + 17, centre[1]) > 45) {
    kept.push(face);
    continue;
  }
  const U = [0, 1, 2].map((k) => ((pb[k] - pa[k]) * (c.v - a.v) - (pc[k] - pa[k]) * (b.v - a.v)) / det);
  const V = [0, 1, 2].map((k) => ((pc[k] - pa[k]) * (b.u - a.u) - (pb[k] - pa[k]) * (c.u - a.u)) / det);
  const O = [0, 1, 2].map((k) => pa[k] - U[k] * a.u - V[k] * a.v);
  const id = `${a.key}:${a.layer}:${O.map((n) => n.toFixed(1))}`;
  const bay = bays.get(id) ?? { key: a.key, layer: a.layer, O, U, V, N: normal, faces: [], area: 0 };
  bay.faces.push(face);
  bay.area += Math.abs(det) / 2;
  for (const p of [a, b, c]) bay.bounds = [Math.min(bay.bounds?.[0] ?? p.u, p.u), Math.min(bay.bounds?.[1] ?? p.v, p.v), Math.max(bay.bounds?.[2] ?? p.u, p.u), Math.max(bay.bounds?.[3] ?? p.v, p.v)];
  bays.set(id, bay);
  winding += Math.sign(dot(cross(sub(pb, pa), sub(pc, pa)), normal));
}
const orientation = winding >= 0 ? 1 : -1;

const added = { v: [], n: [], t: [], f: [] };
const seen = new Map();
const vertex = (p, n, uv) => {
  const key = `${p.map((x) => x.toFixed(4))}|${n.map((x) => x.toFixed(3))}|${uv}`;
  let index = seen.get(key);
  if (index === undefined) {
    index = positions.length + added.v.length + 1;
    added.v.push(`v ${p.map((x) => x.toFixed(4)).join(' ')}`);
    added.n.push(`vn ${n.map((x) => x.toFixed(4)).join(' ')}`);
    added.t.push(`vt ${uv[0]} ${uv[1]}`);
    seen.set(key, index);
  }
  return index;
};
// corners: four {p, uv} in loop order; `normal` is the visible side.
const quad = (corners, normal) => {
  const length = Math.hypot(...normal);
  const n = normal.map((x) => x / length);
  const flip = dot(cross(sub(corners[1].p, corners[0].p), sub(corners[2].p, corners[0].p)), n) * orientation < 0;
  const ids = corners.map((c) => vertex(c.p, n, c.uv));
  if (flip) ids.reverse();
  for (const [x, y, z] of [[0, 1, 2], [0, 2, 3]]) added.f.push(`f ${[ids[x], ids[y], ids[z]].map((i) => `${i}/${i}/${i}`).join(' ')}`);
};

const encode = (key, layer, u, v) => [(key + 0.25 + u / 128) / 8192, 1 - (layer + 0.25 + v / 128) / 32];
let detailed = 0;
for (const bay of bays.values()) {
  const { key, layer, O, U, V, N, bounds } = bay;
  // A wall quad may repeat the bay pattern several times along both axes.
  const [umin, vmin, umax, vmax] = bounds.map((x) => (Math.abs(x - Math.round(x)) < 0.01 ? Math.round(x) : x));
  if (Math.abs(bay.area - (umax - umin) * (vmax - vmin)) > 0.03 * bay.area || umax - umin > 64 || vmax - vmin > 16) {
    kept.push(...bay.faces);
    continue;
  }
  const column = key % 2048;
  const row = 3900 + 6 * Math.floor(key / 2048);
  const texel = (offset) => {
    const i = ((row + offset) * WIDTH + column) * 4;
    return [atlas[i], atlas[i + 1], atlas[i + 2]];
  };
  const [ow, oy, oh] = texel(1).map((x) => x / 255);
  const [shutters, mode] = texel(5);
  const width = Math.hypot(...U);
  const height = Math.hypot(...V);
  const at = (u, v, depth = 0) => [0, 1, 2].map((k) => O[k] + U[k] * u + V[k] * v + N[k] * depth);
  // Wall surface over a local rectangle, keeping the original material coords.
  const wall = (u0, u1, v0, v1, depth = 0) => {
    if (u1 - u0 < 0.001 || v1 - v0 < 0.001) return;
    quad(
      [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => ({ p: at(u, v, depth), uv: encode(key, layer, u, v) })),
      N,
    );
  };
  // A box standing on the wall; all faces share one flat material sample.
  const box = (u0, u1, v0, v1, back, front, uv) => {
    const corner = (u, v, d) => ({ p: at(u, v, d), uv });
    const along = U.map((x) => x / width);
    const up = V.map((x) => x / height);
    quad([corner(u0, v0, front), corner(u1, v0, front), corner(u1, v1, front), corner(u0, v1, front)], N);
    quad([corner(u0, v1, back), corner(u1, v1, back), corner(u1, v1, front), corner(u0, v1, front)], up);
    quad([corner(u0, v0, back), corner(u1, v0, back), corner(u1, v0, front), corner(u0, v0, front)], up.map((x) => -x));
    quad([corner(u0, v0, back), corner(u0, v1, back), corner(u0, v1, front), corner(u0, v0, front)], along.map((x) => -x));
    quad([corner(u1, v0, back), corner(u1, v1, back), corner(u1, v1, front), corner(u1, v0, front)], along);
  };
  const stone = encode(key, 8, 0.5, 0.5);
  const metres = (x) => x / width;
  const rise = (y) => y / height;
  const garage = mode === 5 || mode === 7 || mode === 10;
  const depth = garage ? -0.18 : -0.24;

  for (let j = Math.floor(vmin); j < vmax - 0.001; j++) {
    for (let i = Math.floor(umin); i < umax - 0.001; i++) {
      const u0 = Math.max(umin, i);
      const u1 = Math.min(umax, i + 1);
      const v0 = Math.max(vmin, j);
      const v1 = Math.min(vmax, j + 1);
      // Floor band along the top of every complete storey.
      if (v1 === j + 1) box(u0, u1, v1 - rise(0.14), v1, 0, 0.09, stone);
      const x0 = i + 0.5 - ow / 2;
      const x1 = i + 0.5 + ow / 2;
      const y0 = j + oy;
      const y1 = j + Math.min(oy + oh, 0.995);
      if (mode === 0 || x0 <= u0 + 0.001 || x1 >= u1 - 0.001 || y0 < v0 - 0.001 || y1 > v1 || y1 - y0 < 0.02) {
        wall(u0, u1, v0, v1);
        continue;
      }
      detailed++;
      wall(u0, x0, v0, v1);
      wall(x1, u1, v0, v1);
      wall(x0, x1, v0, y0);
      wall(x0, x1, y1, v1);
      wall(x0, x1, y0, y1, depth);

      const plaster = encode(key, layer, i + (0.5 - ow / 2) / 2, (y0 + y1) / 2);
      const reveal = (a, b, normal) => quad(
        [{ p: at(a[0], a[1]), uv: plaster }, { p: at(b[0], b[1]), uv: plaster }, { p: at(b[0], b[1], depth), uv: plaster }, { p: at(a[0], a[1], depth), uv: plaster }],
        normal,
      );
      reveal([x0, y0], [x0, y1], U);
      reveal([x1, y0], [x1, y1], U.map((x) => -x));
      reveal([x0, y1], [x1, y1], V.map((x) => -x));
      if (y0 - v0 > 0.002) reveal([x0, y0], [x1, y0], V);

      if (garage) continue;
      // Sill, unless the opening is a door reaching the floor slab.
      if (y0 - j > 0.08) box(x0 - metres(0.07), x1 + metres(0.07), y0 - rise(0.08), y0, depth, 0.12, stone);
      // Housing of a roller shutter, then the stone lintel.
      if (shutters > 0) box(x0, x1, y1 - rise(0.17), y1, depth, 0.02, plaster);
      box(x0 - metres(0.09), x1 + metres(0.09), y1, y1 + rise(0.12), 0, 0.06, stone);
    }
  }
}

const out = [];
for (let i = 0; i < positions.length; i++) {
  out.push(`v ${positions[i].map((x) => x.toFixed(4)).join(' ')}`, `vn ${normals[i].join(' ')}`, `vt ${uvs[i].join(' ')}`);
}
for (let i = 0; i < added.v.length; i++) out.push(added.v[i], added.n[i], added.t[i]);
for (const face of kept) out.push(`f ${face.map((i) => `${i + 1}/${i + 1}/${i + 1}`).join(' ')}`);
for (const face of added.f) out.push(face);
// Drop vertices that only belonged to replaced walls.
const used = new Set();
const faceLines = out.filter((line) => line.startsWith('f '));
for (const line of faceLines) for (const part of line.slice(2).split(' ')) used.add(+part.split('/')[0]);
const remap = new Map();
const compact = [];
let index = 0;
for (let i = 0; i < out.length - faceLines.length; i += 3) {
  index++;
  if (!used.has(index)) continue;
  remap.set(index, remap.size + 1);
  compact.push(out[i], out[i + 1], out[i + 2]);
}
for (const line of faceLines) {
  compact.push(`f ${line.slice(2).split(' ').map((part) => { const id = remap.get(+part.split('/')[0]); return `${id}/${id}/${id}`; }).join(' ')}`);
}
writeFileSync(`${models}neighborhood.obj`, `${compact.join('\n')}\n`);
console.log({ bays: detailed, triangles: faceLines.length, vertices: remap.size, orientation });
