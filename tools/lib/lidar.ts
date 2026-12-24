import type { LazPerf } from "laz-perf";
import { CACHE } from "./cell";

/** Name of the 1 km sheet with its south-west corner at these kilometres (EPSG:25831). */
export const sheetName = (eastKm: number, northKm: number): string =>
  `lidar-territorial-v3r1-full1km${eastKm}${String(northKm).slice(1)}-2021-2023.laz`;
export const sheetPath = (eastKm: number, northKm: number): string => `${CACHE}/lidar/${sheetName(eastKm, northKm)}`;

/** Hands every point of a sheet to `visit`: easting, northing, altitude and class. */
export function readPoints(
  laz: LazPerf,
  file: Uint8Array,
  visit: (e: number, n: number, altitude: number, kind: number) => void,
): void {
  const header = new DataView(file.buffer, file.byteOffset, 375);
  const [sx, sy, sz] = [131, 139, 147].map((o) => header.getFloat64(o, true)) as [number, number, number];
  const [ox, oy, oz] = [155, 163, 171].map((o) => header.getFloat64(o, true)) as [number, number, number];

  const input = laz._malloc(file.length);
  laz.HEAPU8.set(file, input);
  const reader = new laz.LASZip();
  reader.open(input, file.length);
  if (reader.getPointFormat() < 6) throw new Error(`Unexpected LAS point format ${reader.getPointFormat()}`);
  const point = laz._malloc(reader.getPointLength());
  const count = reader.getCount();
  const bytes = laz.HEAPU8;
  const ints = laz.HEAP32;
  const at = point >> 2;
  for (let i = 0; i < count; i++) {
    reader.getPoint(point);
    visit(ints[at]! * sx + ox, ints[at + 1]! * sy + oy, ints[at + 2]! * sz + oz, bytes[point + 16]!);
  }
  reader.delete();
  laz._free(point);
  laz._free(input);
}
