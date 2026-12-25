import type { CellId } from "@arraona/shared";
import type { Order, Report } from "./cell-worker";
import type { Far } from "./far/build";

let farWorker: Worker | null = null;

export function closeFarWorker() {
  if (farWorker) {
    farWorker.onmessage = null;
    farWorker.terminate();
    farWorker = null;
  }
}

/** The far view has a thread of its own, which ends with it. */
export function loadFar(known: readonly CellId[], receive: (far: Far) => void) {
  if (farWorker) {
    farWorker.onmessage = null;
    farWorker.terminate();
  }
  const worker = new Worker(new URL("./cell-worker.ts", import.meta.url), { type: "module" });
  farWorker = worker;
  worker.onmessage = ({ data }: MessageEvent<Report>) => {
    if (farWorker !== worker || data.type !== "far") return;
    farWorker = null;
    worker.onmessage = null;
    worker.terminate();
    receive(data.far);
  };
  worker.postMessage({ type: "far", known } satisfies Order);
}
