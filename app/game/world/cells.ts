import { create } from "zustand";
import { type CellId, type Deck, type DrivingEvent, HALF, type Water, cellAt, cellCentre } from "../contracts";
import type { CellPhysics } from "../player/physics/cellPhysics";
import type { TrafficSource } from "../traffic/source";
import { type FarTerrain, farHeight } from "./far/build";
import { DeckHeights } from "./decks";
import { APRON } from "./ground/apron";
import { type Heights, heightAt } from "./groundGeometry";
import { levelAt } from "./water/build";

/** A cell the player can drive on. Its parts use its own coordinates; add x and z to get to the map. */
export interface LoadedCell {
  readonly id: CellId;
  /** Middle of the cell in map coordinates. */
  readonly x: number;
  readonly z: number;
  /** A flat test surface needs no height grid. */
  readonly heights: Heights | null;
  readonly decks: readonly Deck[];
  readonly water: readonly Water[];
  readonly physics: CellPhysics;
  readonly traffic: TrafficSource | null;
}

export interface CellListener {
  /** The ground exists and answers `groundHeight`; the visuals follow. Called at once for cells already loaded. */
  arrive(cell: LoadedCell): void;
  /** Called while the cell is still in `loaded`, so it can be told apart. Everything made for it goes now. */
  leave(cell: LoadedCell): void;
}

/** What the interface shows about the map. */
export const useCells = create<{
  /** Every cell of the map, empty until cells.json arrives. */
  known: readonly CellId[];
  /** Cells the player is waiting for right now. */
  loading: readonly CellId[];
  /** Events of the whole map, in map coordinates. */
  events: readonly DrivingEvent[];
}>()(() => ({ known: [], loading: [], events: [] }));

const loaded = new Map<CellId, LoadedCell>();
/** Bridges of the loaded cells. */
const decks = new Map<CellId, DeckHeights[]>();
const listeners = new Set<CellListener>();
/** How many requests hold each cell. */
const holds = new Map<CellId, number>();
const arrivals = new Map<CellId, PromiseWithResolvers<void>>();
const sights = new Map<CellId, PromiseWithResolvers<void>>();
/** Loaded cells with everything there is to see on the screen. */
const complete = new Set<CellId>();

function when(id: CellId, done: { has(id: CellId): boolean }, pending: Map<CellId, PromiseWithResolvers<void>>) {
  if (done.has(id)) return;
  let entry = pending.get(id);
  if (!entry) pending.set(id, (entry = Promise.withResolvers<void>()));
  return entry.promise;
}

export interface CellRequest {
  /** The cells can be driven on. */
  ready: Promise<void>;
  /** Their streets and buildings are on the screen as well. */
  visible: Promise<void>;
  /** Lets the cells go once the player is far from them. */
  release(): void;
}

export const cells = {
  loaded: loaded as ReadonlyMap<CellId, LoadedCell>,
  complete: complete as ReadonlySet<CellId>,
  /** Whether the map has this cell, loaded or not. */
  exists: (id: CellId) => useCells.getState().known.includes(id),
  subscribe(listener: CellListener): () => void {
    listeners.add(listener);
    for (const cell of loaded.values()) listener.arrive(cell);
    return () => listeners.delete(listener);
  },
};

/** Loads cells and keeps them, near the player or not, until released: for jumps and events. */
export function requestCells(ids: readonly CellId[]): CellRequest {
  const wanted = ids.filter(cells.exists);
  for (const id of wanted) holds.set(id, (holds.get(id) ?? 0) + 1);
  let held = true;
  return {
    ready: Promise.all(wanted.map((id) => when(id, loaded, arrivals))).then(() => {}),
    visible: Promise.all(wanted.map((id) => when(id, complete, sights))).then(() => {}),
    release() {
      if (!held) return;
      held = false;
      for (const id of wanted) {
        const left = holds.get(id)! - 1;
        if (left > 0) holds.set(id, left);
        else holds.delete(id);
      }
    },
  };
}

/** Cells that requests hold. For the streaming only. */
export const heldCells = (): Iterable<CellId> => holds.keys();

/** For the streaming only. */
export function addCell(id: CellId, parts: Omit<LoadedCell, "id" | "x" | "z">): LoadedCell {
  const cell: LoadedCell = { id, ...cellCentre(id), ...parts };
  loaded.set(id, cell);
  if (cell.decks.length > 0)
    decks.set(
      id,
      cell.decks.map((deck) => new DeckHeights(deck, cell.x, cell.z)),
    );
  for (const listener of listeners) listener.arrive(cell);
  arrivals.get(id)?.resolve();
  arrivals.delete(id);
  return cell;
}

/** For the streaming only. */
export function completeCell(id: CellId): void {
  complete.add(id);
  sights.get(id)?.resolve();
  sights.delete(id);
}

/** For the streaming only. */
export function removeCell(id: CellId): void {
  const cell = loaded.get(id);
  if (!cell) return;
  for (const listener of listeners) listener.leave(cell);
  loaded.delete(id);
  decks.delete(id);
  complete.delete(id);
}

let farTerrain: FarTerrain | null = null;
/** For the streaming only. */
export function setFarTerrain(terrain: FarTerrain | null): void {
  farTerrain = terrain;
}

/** Up to here above its feet, whoever stands under a bridge still stands under it, metres. */
const STEP_UP = 0.5;

/**
 * Height of what one stands on at a point of the map: the ground with its kerbs, or, for whoever is at height `y`, the
 * highest surface that is not above. Without `y`, the ground below any bridge.
 */
export function groundHeight(x: number, z: number, y?: number): number {
  const ground = openGround(x, z);
  if (y === undefined) return ground;
  let height = ground;
  for (const list of decks.values()) {
    for (const deck of list) {
      const top = deck.at(x, z);
      if (top > height && top <= y + STEP_UP) height = top;
    }
  }
  return height;
}

/** Height of the water at a point of the map, or -Infinity where there is none. The bed is `groundHeight(x, z)`. */
export function waterLevel(x: number, z: number): number {
  const cell = loaded.get(cellAt(x, z));
  return cell ? levelAt(cell.water, x - cell.x, z - cell.z) : -Infinity;
}

/** Beyond the loaded cells, the ground of the far view. */
function openGround(x: number, z: number): number {
  let cell = loaded.get(cellAt(x, z));
  if (!cell) {
    let nearest = Infinity;
    for (const other of loaded.values()) {
      const distance = Math.max(Math.abs(x - other.x), Math.abs(z - other.z));
      if (distance >= nearest) continue;
      nearest = distance;
      cell = other;
    }
    if (farTerrain && nearest > HALF + APRON) return farHeight(farTerrain, x, z);
    if (!cell) return 0;
  }
  return cell.heights ? heightAt(cell.heights, x - cell.x, z - cell.z) : 0;
}
