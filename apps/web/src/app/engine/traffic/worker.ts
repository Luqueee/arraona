import type { CellId } from "@arraona/shared";
import { NetworkBuilder, type RoadSource } from "@arraona/traffic";

/** A cell has come, with all the cells of the map, or has gone. */
export type Order = { add: CellId; source: RoadSource; known: readonly CellId[] } | { remove: CellId };

let known: ReadonlySet<CellId> = new Set();
const builder = new NetworkBuilder((id) => known.has(id));
let due = false;

function build() {
  due = false;
  const network = builder.build();
  const buffers = Object.values(network).flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer as ArrayBuffer] : []));
  self.postMessage(network, { transfer: buffers });
}

self.onmessage = ({ data }: MessageEvent<Order>) => {
  if ("add" in data) {
    known = new Set(data.known);
    builder.add(data.add, data.source);
  } else builder.remove(data.remove);
  if (due) return;
  due = true;
  // Cells that come together share one build.
  setTimeout(build, 0);
};
