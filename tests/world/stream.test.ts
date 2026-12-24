import { expect, test } from "bun:test";
import { cells, useCells } from "../../apps/web/src/shared/world/cells";
import { closeMap, follow, setStage } from "../../apps/web/src/shared/world/stream";

interface Message {
  type: string;
  id?: string;
}

test("streaming unloads a distant cell and builds it again on return", () => {
  const previousWorker = globalThis.Worker;
  const previousKnown = useCells.getState().known;
  const workers: FakeWorker[] = [];
  class FakeWorker {
    messages: Message[] = [];
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    constructor() {
      workers.push(this);
    }
    postMessage(message: Message) {
      this.messages.push(message);
    }
    terminate() {}
    receive(data: unknown) {
      this.onmessage?.({ data });
    }
  }
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  const arrived: string[] = [];
  const left: string[] = [];
  const detach = setStage({ arrive: (id) => arrived.push(id), leave: (id) => left.push(id), setFar() {} });
  try {
    useCells.setState({ known: ["0_0", "3_0"] });
    follow(0, 0, 0, 0);
    expect(workers[0]!.messages[0]).toMatchObject({ type: "build", id: "0_0" });
    workers[0]!.receive({ type: "ground", id: "0_0", heights: {}, decks: [], water: [], physics: {}, traffic: {} });
    workers[0]!.receive({ type: "visuals", id: "0_0", visuals: {} });
    expect(arrived).toEqual(["0_0"]);
    follow(3000, 0, 0, 0);
    expect(left).toEqual(["0_0"]);
    expect(cells.loaded.has("0_0")).toBe(false);
    expect(workers[0]!.messages.at(-1)).toMatchObject({ type: "build", id: "3_0" });
    follow(0, 0, 0, 0);
    expect(workers[0]!.messages.at(-1)).toMatchObject({ type: "cancel", id: "3_0" });
    workers[0]!.receive({ type: "stopped", id: "3_0" });
    follow(0, 0, 0, 0);
    expect(
      workers
        .flatMap((worker) => worker.messages)
        .filter((message) => message.type === "build" && message.id === "0_0"),
    ).toHaveLength(2);
    useCells.setState({ known: ["6_0"] });
    follow(6000, 0, 0, 0);
    expect(workers.flatMap((worker) => worker.messages)).toContainEqual(
      expect.objectContaining({ type: "build", id: "6_0" }),
    );
  } finally {
    closeMap();
    detach();
    useCells.setState({ known: previousKnown, loading: [] });
    globalThis.Worker = previousWorker;
  }
});
