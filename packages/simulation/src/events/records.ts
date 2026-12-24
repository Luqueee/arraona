import { useGame } from "@arraona/shared";

export interface EventRecord {
  /** Seconds. */
  time: number;
  /** Cumulative seconds at every checkpoint crossed, laps included. The last one equals `time`. */
  splits: number[];
}

/** Every car has its own records: the fast ones would always beat the rest. */
function keyOf(id: string): string {
  const { carId, modId } = useGame.getState();
  return `arraona.record.${modId ?? carId}.${id}`;
}

function isEventRecord(value: unknown): value is EventRecord {
  if (typeof value !== "object" || value === null || !("time" in value) || !("splits" in value)) return false;
  const { time, splits } = value;
  if (typeof time !== "number" || !Number.isFinite(time) || time <= 0) return false;
  if (!Array.isArray(splits) || splits.length === 0) return false;
  let last = 0;
  for (const split of splits as unknown[]) {
    if (typeof split !== "number" || !(split >= last)) return false;
    last = split;
  }
  return Math.abs(last - time) < 0.01;
}

/** Best run of an event in the car the player has now, or null when there is none or what is stored makes no sense. */
export function readRecord(id: string): EventRecord | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyOf(id)) ?? "null");
    return isEventRecord(value) ? value : null;
  } catch {
    // Damaged JSON, or a browser that denies storage: play on without a reference.
    return null;
  }
}

export function writeRecord(id: string, record: EventRecord) {
  try {
    localStorage.setItem(keyOf(id), JSON.stringify(record));
  } catch {
    // Storage denied or full: the run still counts, it just is not remembered.
  }
}
