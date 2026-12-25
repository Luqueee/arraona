import { type CellId, type CellsFile, type EventsFile, profile, record } from "@arraona/shared";
import type { Order, Report, Visuals } from "./cell-worker";
import type { Far } from "./far/build";
import { addCell, cells, heldCells, removeCell, resetVisibility, setFarTerrain, useCells } from "./cells";
import { MOST, resetWanted, wantedCells } from "./stream-wanted";
import { closeFarWorker, loadFar } from "./stream-far";
import { distanceTo, joinedOf } from "./stream-cells";
export { distanceTo } from "./stream-cells";

/** Cells farther than this are let go. Well beyond NEAR, so that turning around at a border costs nothing. */
const FAR = 700;
/** The player waits for a missing cell when its edge is this close, metres. */
const WAITING = 90;
const RETRY = 5000;
/** Threads that build cells. Two, because a corner can bring two cells at the same time. */
const THREADS = 2;
const option = new URLSearchParams(globalThis.location?.search).get("geometry");
const geometry = option === "ts" || option === "scalar" || option === "simd" ? option : undefined;

interface Thread {
  worker: Worker;
  building: CellId | null;
  request: number;
  /** Nobody wants what it builds any more. Until it says that it has stopped, whatever it sends is thrown away. */
  cancelled: boolean;
}

/** Shows cells. It may keep a cell a little hidden until all of it is ready. */
export interface Stage {
  arrive(id: CellId, visuals: Visuals): void;
  leave(id: CellId): void;
  /** Comes once, before or after the first cells. */
  setFar(far: Far): void;
}

const threads: Thread[] = [];
/** Cells that came apart: built, not yet handed to the stage, which may not be there at first. */
const pending = new Map<CellId, Visuals>();
// A run spanning two implementations must never be labelled as pure WASM.
export let geometryEffective: Extract<Report, { type: "visuals" }>["effective"] | null = null;
const failedUntil = new Map<CellId, number>();
let stage: Stage | null = null;
let far: Far | null = null;
let nextRequest = 0;
let mapGeneration = 0;

const starts = new WeakMap<Thread, number>();
const rebuild = new Set<CellId>();

/** Loads what the whole map shares. Cells follow with `follow`. */
export async function openMap(signal: AbortSignal): Promise<void> {
  const generation = ++mapGeneration;
  const [index, events] = await Promise.all(
    ["/world/cells.json", "/world/events.json"].map(async (path) => {
      const response = await fetch(path, { signal });
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return response.json() as Promise<unknown>;
    }),
  );
  if (generation !== mapGeneration || signal.aborted) return;
  useCells.setState({
    known: (index as CellsFile).cells.map(({ id }) => id),
    events: (events as EventsFile).events,
  });
  loadFar(useCells.getState().known, (loaded) => {
    far = loaded;
    setFarTerrain(far.terrain);
    stage?.setFar(far);
  });
}

/** From now on cells are shown on this stage. Returns what ends it. */
export function setStage(next: Stage): () => void {
  stage = next;
  // The retired stage owned every uploaded mesh. Keep physics alive while workers rebuild them.
  resetVisibility();
  rebuild.clear();
  for (const id of cells.loaded.keys()) if (!pending.has(id)) rebuild.add(id);
  if (far) next.setFar(far);
  for (const [id, visuals] of pending) next.arrive(id, visuals);
  pending.clear();
  return () => {
    stage = null;
  };
}

/**
 * Loads and lets go cells for a player at (x, z) who moves at (vx, vz) metres per second. Cheap; call it a few times
 * per second.
 */
export function follow(x: number, z: number, vx: number, vz: number): void {
  const wanted = wantedCells(x, z, vx, vz);
  for (const id of heldCells()) if (!wanted.includes(id)) wanted.unshift(id);

  releaseSpare(wanted, x, z);
  cancelDistant(wanted, x, z);
  schedule(wanted);

  const held = new Set(heldCells());
  const loading = wanted.filter((id) => !cells.loaded.has(id) && (held.has(id) || distanceTo(id, x, z) < WAITING));
  if (loading.join() !== useCells.getState().loading.join()) useCells.setState({ loading });
}

function releaseSpare(wanted: CellId[], x: number, z: number) {
  // Farthest first: near a corner of the map's grid more cells would stay than fit in memory.
  const spare = [...cells.loaded.keys()].filter((id) => !wanted.includes(id));
  spare.sort((a, b) => distanceTo(b, x, z) - distanceTo(a, x, z));
  let excess = cells.loaded.size - MOST;
  for (const id of spare) {
    if (distanceTo(id, x, z) < FAR && excess-- <= 0) continue;
    rebuild.delete(id);
    if (!pending.delete(id)) stage?.leave(id);
    removeCell(id);
  }
}

function cancelDistant(wanted: CellId[], x: number, z: number) {
  for (const thread of threads) {
    const id = thread.building;
    if (!id || thread.cancelled || wanted.includes(id) || distanceTo(id, x, z) <= FAR) continue;
    thread.cancelled = true;
    send(thread, { type: "cancel", id, request: thread.request });
  }
}

function schedule(wanted: CellId[]) {
  for (const id of wanted) {
    if (!shouldSchedule(id)) continue;
    const thread = threads.find((t) => !t.building) ?? (threads.length < THREADS ? spawn() : undefined);
    if (!thread) break;
    thread.building = id;
    thread.request = ++nextRequest;
    if (profile) starts.set(thread, performance.now());

    send(thread, {
      type: "build",
      id,
      request: thread.request,
      joined: joinedOf(id),
      geometry,
    });
  }
}

function shouldSchedule(id: CellId): boolean {
  return !(
    (cells.loaded.has(id) && !rebuild.has(id)) ||
    threads.some((t) => t.building === id) ||
    (failedUntil.get(id) ?? 0) > performance.now()
  );
}

/** Lets go of everything, for when the game goes away. */
export function closeMap(): void {
  geometryEffective = null;
  mapGeneration++;
  for (const { worker } of threads) {
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
  }
  threads.length = 0;
  closeFarWorker();
  far = null;
  resetWanted();
  setFarTerrain(null);
  failedUntil.clear();
  for (const id of Array.from(cells.loaded.keys())) {
    rebuild.delete(id);
    if (!pending.delete(id)) stage?.leave(id);
    removeCell(id);
  }
  pending.clear();
  rebuild.clear();
  useCells.setState({ loading: [] });
}

const send = ({ worker }: Thread, order: Order) => worker.postMessage(order);

function spawn(): Thread {
  const worker = new Worker(new URL("./cell-worker.ts", import.meta.url), {
    type: "module",
  });
  const thread: Thread = {
    worker,
    building: null,
    request: 0,
    cancelled: false,
  };
  worker.onmessage = ({ data }: MessageEvent<Report>) => receive(thread, data);
  worker.onerror = (event) => {
    if (thread.building)
      receive(thread, {
        type: "failed",
        id: thread.building,
        request: thread.request,
        message: event.message,
      });
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    const index = threads.indexOf(thread);
    if (index !== -1) threads.splice(index, 1);
  };
  threads.push(thread);
  return thread;
}

function receiveGround(thread: Thread, report: Extract<Report, { type: "ground" }>) {
  const { id, heights, decks, water, physics, traffic } = report;
  if (thread.cancelled || cells.loaded.has(id)) return;
  addCell(id, { heights, decks, water, physics, traffic });
  if (profile) record(profile.groundReady, starts.get(thread)!);
}

function isCurrent(thread: Thread, id: CellId, request: number) {
  return threads.includes(thread) && thread.building === id && thread.request === request;
}

function receive(thread: Thread, report: Report) {
  if (report.type === "far") return;
  const { id } = report;
  if (!isCurrent(thread, id, report.request)) return;
  if (report.type === "ground") {
    receiveGround(thread, report);
    return;
  }
  const { cancelled } = thread;
  thread.building = null;
  thread.cancelled = false;
  if (cancelled) {
    // Ground may already have arrived before its visuals were cancelled.
    if (!rebuild.has(id) && cells.loaded.has(id)) removeCell(id);
    return;
  }
  if (report.type === "visuals") receiveVisuals(thread, report);
  else if (report.type === "failed") failCell(id, report.message);
}

function receiveVisuals(thread: Thread, report: Extract<Report, { type: "visuals" }>) {
  const { id } = report;
  // It can have left again while its visuals were still being built.
  if (!cells.loaded.has(id)) return;
  geometryEffective = geometryEffective === null || geometryEffective === report.effective ? report.effective : "mixed";
  if (profile) record(profile.visualsReady, starts.get(thread)!);
  rebuild.delete(id);
  if (stage) stage.arrive(id, report.visuals);
  else pending.set(id, report.visuals);
}

function failCell(id: CellId, message: string) {
  console.error(`Cell ${id}: ${message}`);
  if (!rebuild.has(id) && cells.loaded.has(id)) removeCell(id);
  failedUntil.set(id, performance.now() + RETRY);
  for (const listener of failures) listener(message);
}

const failures = new Set<(message: string) => void>();
/** Hears of every cell that could not be built. It is tried again. */
export function onFailure(listener: (message: string) => void): () => void {
  failures.add(listener);
  return () => failures.delete(listener);
}
