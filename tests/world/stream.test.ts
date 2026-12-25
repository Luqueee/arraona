import { expect, test } from "bun:test";
import { cells, useCells } from "../../apps/web/src/shared/world/cells";
import { closeMap, follow, setStage } from "../../apps/web/src/shared/world/stream";

interface Message {
  type: string;
  id?: string;
  request?: number;
}

function streamingWorker(workers: StreamingWorker[]) {
  return class FakeWorker {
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
    receive(data: Message) {
      const request =
        data.request ??
        this.messages.filter((message) => message.type === "build" && message.id === data.id).at(-1)?.request;
      this.onmessage?.({ data: { ...data, request } });
    }
  };
}
type StreamingWorker = { messages: Message[]; receive(data: Message): void };

function deliverGround(worker: StreamingWorker) {
  worker.receive({
    type: "ground",
    id: "0_0",
    heights: {},
    decks: [],
    water: [],
    physics: {},
    traffic: {},
  } as Message);
}

test("streaming unloads a distant cell and builds it again on return", () => {
  const previousWorker = globalThis.Worker;
  const previousKnown = useCells.getState().known;
  const workers: StreamingWorker[] = [];
  globalThis.Worker = streamingWorker(workers) as unknown as typeof Worker;
  const arrived: string[] = [];
  const left: string[] = [];
  const detach = setStage({
    arrive: (id) => arrived.push(id),
    leave: (id) => left.push(id),
    setFar() {},
  });
  try {
    useCells.setState({ known: ["0_0", "3_0"] });
    follow(0, 0, 0, 0);
    expect(workers[0]!.messages[0]).toMatchObject({ type: "build", id: "0_0" });
    deliverGround(workers[0]!);
    workers[0]!.receive({ type: "visuals", id: "0_0", visuals: {} } as Message);
    expect(arrived).toEqual(["0_0"]);
    follow(3000, 0, 0, 0);
    expect(left).toEqual(["0_0"]);
    expect(cells.loaded.has("0_0")).toBe(false);
    expect(workers[0]!.messages.at(-1)).toMatchObject({
      type: "build",
      id: "3_0",
    });
    follow(0, 0, 0, 0);
    expect(workers[0]!.messages.at(-1)).toMatchObject({
      type: "cancel",
      id: "3_0",
    });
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

function closingWorker(workers: ClosingWorker[]) {
  return class FakeWorker {
    messages: Message[] = [];
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    terminated = false;
    constructor() {
      workers.push(this);
    }
    postMessage(message: Message) {
      this.messages.push(message);
    }
    terminate() {
      this.terminated = true;
    }
  };
}
type ClosingWorker = {
  messages: Message[];
  onmessage: ((event: { data: unknown }) => void) | null;
  terminated: boolean;
};

function groundMessage() {
  return {
    type: "ground",
    id: "0_0",
    heights: {},
    decks: [],
    water: [],
    physics: {},
    traffic: {},
  };
}

test("discarded and closed worker responses cannot resurrect a reopened cell", () => {
  const previousWorker = globalThis.Worker;
  const previousKnown = useCells.getState().known;
  const workers: ClosingWorker[] = [];
  globalThis.Worker = closingWorker(workers) as unknown as typeof Worker;
  const arrived: string[] = [];
  const detach = setStage({
    arrive: (id) => arrived.push(id),
    leave() {},
    setFar() {},
  });
  try {
    useCells.setState({ known: ["0_0", "3_0"] });
    follow(0, 0, 0, 0);
    const worker = workers[0]!;
    const first = worker.messages[0]!.request!;
    const deliver = worker.onmessage!;
    follow(3000, 0, 0, 0);
    expect(workers.length).toBeLessThanOrEqual(2);
    deliver({ data: { type: "stopped", id: "0_0", request: first } });
    follow(0, 0, 0, 0);
    const second = worker.messages
      .filter((message) => message.type === "build" && message.id === "0_0")
      .at(-1)!.request!;
    expect(second).not.toBe(first);
    const ground = groundMessage();
    deliver({ data: { ...ground, request: first } });
    deliver({
      data: { type: "visuals", id: "0_0", request: first, visuals: {} },
    });
    expect(cells.loaded.has("0_0")).toBe(false);
    deliver({ data: { ...ground, request: second } });
    deliver({
      data: { type: "visuals", id: "0_0", request: second, visuals: {} },
    });
    expect(arrived).toEqual(["0_0"]);
    closeMap();
    expect(worker.terminated).toBe(true);
    follow(0, 0, 0, 0);
    deliver({ data: { ...ground, request: second } });
    expect(cells.loaded.has("0_0")).toBe(false);
    expect(arrived).toEqual(["0_0"]);
  } finally {
    closeMap();
    detach();
    useCells.setState({ known: previousKnown, loading: [] });
    globalThis.Worker = previousWorker;
  }
});
