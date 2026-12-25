import { CELL, HALF, cellCentre, type CellId, type WorldData } from "@arraona/shared";

const RESOLUTION = 1024;
const SIZE = RESOLUTION + 2;
const STEP = CELL / RESOLUTION;
const SHOP_DEPTH = 10;
const SHOP_SIDE = 5;

interface Point {
  x: number;
  z: number;
}
export interface ShopLight extends Point {
  nx: number;
  nz: number;
  width: number;
}
type Light = Point & { radius: number } & (
    | { kind: "lamp"; prop: number; dark: boolean }
    | (ShopLight & { kind: "shop" })
  );
export interface LightMap extends Point {
  sources: Light[];
  data: Uint8Array<ArrayBuffer>;
}

function fade(t: number) {
  return t * t * (3 - 2 * t);
}

function strength(source: Light, dx: number, dz: number) {
  if (source.kind === "lamp") {
    const r2 = (dx * dx + dz * dz) / (source.radius * source.radius);
    return r2 >= 1 ? 0 : fade(1 - Math.sqrt(r2));
  }
  const forward = dx * source.nx + dz * source.nz;
  if (forward <= 0 || forward >= SHOP_DEPTH) return 0;
  const side = Math.abs(dx * source.nz - dz * source.nx);
  const lateral = Math.max(0, side - source.width / 2) / SHOP_SIDE;
  return lateral >= 1 ? 0 : fade(1 - lateral) * fade(1 - forward / SHOP_DEPTH);
}

interface Region {
  ox: number;
  oz: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
function paintOwner(tile: LightMap, owner: LightMap, { ox, oz, x0, x1, z0, z1 }: Region) {
  for (const light of owner.sources) {
    if (light.kind === "lamp" && light.dark) continue;
    const left = Math.max(x0, Math.ceil((light.x - light.radius - ox) / STEP));
    const right = Math.min(x1, Math.floor((light.x + light.radius - ox) / STEP));
    if (left > right) continue;
    const top = Math.max(z0, Math.ceil((light.z - light.radius - oz) / STEP));
    const bottom = Math.min(z1, Math.floor((light.z + light.radius - oz) / STEP));
    const channel = light.kind === "lamp" ? 0 : 1;
    for (let row = top; row <= bottom; row++) {
      const dz = oz + row * STEP - light.z;
      for (let col = left; col <= right; col++) {
        const i = (row * SIZE + col) * 2 + channel;
        tile.data[i] = Math.min(255, tile.data[i]! + Math.round(255 * strength(light, ox + col * STEP - light.x, dz)));
      }
    }
  }
}
/** A dirty footprint is cleared and repainted from every overlapping source, even across seams. */
export function paintLights(tile: LightMap, owners: Iterable<LightMap>, dirty?: Light) {
  const ox = tile.x - HALF - STEP / 2;
  const oz = tile.z - HALF - STEP / 2;
  const x0 = dirty ? Math.max(0, Math.ceil((dirty.x - dirty.radius - ox) / STEP)) : 0;
  const x1 = dirty ? Math.min(SIZE - 1, Math.floor((dirty.x + dirty.radius - ox) / STEP)) : SIZE - 1;
  const z0 = dirty ? Math.max(0, Math.ceil((dirty.z - dirty.radius - oz) / STEP)) : 0;
  const z1 = dirty ? Math.min(SIZE - 1, Math.floor((dirty.z + dirty.radius - oz) / STEP)) : SIZE - 1;
  if (x0 > x1 || z0 > z1) return false;
  if (dirty) for (let row = z0; row <= z1; row++) tile.data.fill(0, (row * SIZE + x0) * 2, (row * SIZE + x1 + 1) * 2);
  const region = { ox, oz, x0, x1, z0, z1 };
  for (const owner of owners) paintOwner(tile, owner, region);
  return true;
}

/** World-space sources and one extra texel on each side for bilinear filtering. */
export function buildLightMap(
  id: CellId,
  props: Pick<WorldData["props"], "items" | "trees">,
  shops: ShopLight[],
): LightMap {
  const { x, z } = cellCentre(id);
  const sources: Light[] = [];
  for (let i = 0; i < props.items.length; i++) {
    const item = props.items[i]!;
    if (item.type === "lamp_post")
      sources.push({
        kind: "lamp",
        x: x + item.x,
        z: z + item.z,
        radius: 16,
        prop: props.trees.length + i,
        dark: false,
      });
  }
  for (const shop of shops)
    sources.push({
      kind: "shop",
      ...shop,
      x: x + shop.x,
      z: z + shop.z,
      radius: Math.hypot(shop.width / 2 + SHOP_SIDE, SHOP_DEPTH),
    });
  const tile = { x, z, sources, data: new Uint8Array(SIZE * SIZE * 2) };
  paintLights(tile, [tile]);
  return tile;
}
