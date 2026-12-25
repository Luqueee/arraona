import { OPENING, type Frame, type Opening } from "./writers";

/** An illuminated, uncovered shop opening, in cell-local metres. */
export interface ShopLight {
  x: number;
  z: number;
  nx: number;
  nz: number;
  width: number;
}

export function partIndex(source: number | { index: number }): number {
  return typeof source === "number" ? source : source.index;
}

export function partLights(source: number | { shopLights?: ShopLight[] }): ShopLight[] | undefined {
  return typeof source === "number" ? undefined : source.shopLights;
}

/** Keep the same integer lamp choice as the facade shader. */
export function collectShopLight(
  lights: ShopLight[] | undefined,
  frame: Frame,
  span: { start: number; end: number; seed: number },
  hole?: { type: Opening; frame: number; width: number },
) {
  if (!lights || hole?.type !== OPENING.shop || hole.frame >>> 24 !== 0 || Math.floor(span.seed / 2) % 5 >= 3) return;
  const centre = (span.start + span.end) / 2;
  lights.push({
    x: frame.x + frame.tx * centre,
    z: frame.z + frame.tz * centre,
    nx: frame.nx,
    nz: frame.nz,
    width: hole.width,
  });
}
