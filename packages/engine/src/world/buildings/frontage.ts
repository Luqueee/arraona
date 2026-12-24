import shopFronts from "./shop-fronts.json";
import type { Style } from "./style";
import type { Frame } from "./writers";

export function bayCount(style: Style, length: number, margin: number, inset = 0) {
  const target = Math.max(1, Math.round((length - inset) / style.bay));
  if (!style.housing) return target;
  return Math.max(1, Math.min(target, Math.floor(length / (style.openW + margin))));
}

// Recent glazing can fit beneath a low parapet without moving the shared floor line.
export function storeyClearance(style: Style) {
  return style.housing && style.kind === "recent" ? 2.15 : 2.45;
}

export function fullHeightGlazing(style: Style) {
  return style.balcony !== "none" || (style.housing !== "house" && style.seed % 3 === 0);
}

export function compactEntrance(style: Style) {
  return style.kind === "block" || style.kind === "office" || (style.kind === "recent" && style.housing !== "house");
}

export function shopPoints(id: string) {
  return (shopFronts as Record<string, number[][]>)[id];
}

export function shopPosition(f: Frame, point: readonly number[]) {
  const dx = point[0]! - f.x,
    dz = point[1]! - f.z;
  const u = dx * f.tx + dz * f.tz;
  if (u >= 0 && u < f.length && Math.abs(dx * f.nx + dz * f.nz) <= 0.05) return u;
}

export function mappedShops(id: string, f: Frame, bays: number) {
  const fronts = shopPoints(id);
  if (!fronts) return;
  const mapped = new Map<number, number>();
  for (const point of fronts) {
    const u = shopPosition(f, point);
    if (u !== undefined) mapped.set(Math.floor((u * bays) / f.length), point[2]!);
  }
  return mapped;
}

export function singleAccess(length: number, shop: boolean, formal: boolean, random: () => number) {
  if (shop && length > 2.2) return "shop";
  return !formal && length > 2.9 && random() < 0.3 ? "garage" : "door";
}
