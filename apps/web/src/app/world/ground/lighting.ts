import { CELL, type CellId } from "@arraona/shared";
import { DataTexture, LinearFilter, RGFormat } from "three";
import { type LightMap, paintLights } from "~/shared/world";

interface Tile extends LightMap {
  id: CellId;
  texture: DataTexture;
}

/** The worker painted the interior; only shared borders and damaged lamps change here. */
export class GroundLighting {
  private readonly tiles = new Map<CellId, Tile>();
  readonly changed = new Set<CellId>();

  lampAt(id: CellId, x: number, z: number) {
    const tile = this.tiles.get(id);
    if (!tile) return 0;
    const size = tile.texture.image.width;
    const scale = (size - 2) / CELL;
    const col = Math.floor((x - tile.x) * scale + size / 2);
    const row = Math.floor((z - tile.z) * scale + size / 2);
    if (col < 0 || col >= size || row < 0 || row >= size) return 0;
    return tile.data[(row * size + col) * 2]! / 255;
  }

  private mark(tile: Tile) {
    tile.texture.needsUpdate = true;
    this.changed.add(tile.id);
  }

  arrive(id: CellId, map: LightMap): DataTexture {
    const size = Math.sqrt(map.data.length / 2);
    const texture = new DataTexture(map.data, size, size, RGFormat);
    texture.magFilter = texture.minFilter = LinearFilter;
    const tile = { ...map, texture, id };
    this.mark(tile);
    this.tiles.set(id, tile);
    for (const other of this.tiles.values()) {
      if (other === tile) continue;
      this.refresh(other, tile);
      this.refresh(tile, other);
    }
    return texture;
  }

  leave(id: CellId) {
    const tile = this.tiles.get(id);
    if (!tile) return;
    this.tiles.delete(id);
    this.changed.delete(id);
    tile.texture.dispose();
    for (const other of this.tiles.values()) this.refresh(other, tile);
  }

  setDark(id: CellId, prop: number, dark: boolean) {
    const tile = this.tiles.get(id);
    if (!tile) return;
    for (const source of tile.sources) {
      if (source.kind !== "lamp" || source.prop !== prop || source.dark === dark) continue;
      source.dark = dark;
      for (const other of this.tiles.values()) {
        if (paintLights(other, this.tiles.values(), source)) this.mark(other);
      }
    }
  }

  dispose() {
    for (const tile of this.tiles.values()) tile.texture.dispose();
    this.tiles.clear();
    this.changed.clear();
  }

  private refresh(tile: Tile, owner: Tile) {
    let changed = false;
    for (const source of owner.sources) {
      if (paintLights(tile, this.tiles.values(), source)) changed = true;
    }
    if (changed) this.mark(tile);
  }
}
