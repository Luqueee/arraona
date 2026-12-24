import { telemetry } from "@arraona/protocol";

type Report = ReturnType<typeof telemetry.parse>;
type Sample = Extract<Report, { kind: "profile" }>;
type Incident = Exclude<Report["kind"], "profile"> | "drop" | "reconnect" | "leave";
interface Seat {
  number: number;
  lastReport: number;
  lastEvent: number;
  sample?: Sample;
}

/** Session ids are never exposed to operators. Only the latest sample per current seat is kept. */
export class Observatory {
  private readonly seats = new Map<string, Seat>();
  private readonly events: { at: number; seat: number; kind: Incident }[] = [];
  private serial = 0;
  private drops = 0;
  private errors = 0;
  private recoveries = 0;

  join(id: string) {
    this.seats.set(id, { number: ++this.serial, lastReport: -Infinity, lastEvent: -Infinity });
  }

  private record(seat: Seat, kind: Incident) {
    this.events.unshift({ at: Date.now(), seat: seat.number, kind });
    if (this.events.length > 50) this.events.pop();
  }

  connection(id: string, kind: "drop" | "reconnect" | "leave") {
    const seat = this.seats.get(id);
    if (!seat) return;
    if (kind === "drop") this.drops++;
    if (kind === "reconnect") this.recoveries++;
    if (kind === "leave") this.seats.delete(id);
    this.record(seat, kind);
  }

  accept(id: string, raw: unknown) {
    const seat = this.seats.get(id);
    if (!seat) return;
    const parsed = telemetry.safeParse(raw);
    if (!parsed.success) return;
    const now = performance.now();
    if (parsed.data.kind === "profile") {
      if (now - seat.lastReport < 2000) return;
      seat.lastReport = now;
      seat.sample = parsed.data;
    } else {
      if (now - seat.lastEvent < 500) return;
      seat.lastEvent = now;
      if (parsed.data.kind !== "webglcontextrestored") this.errors++;
      this.record(seat, parsed.data.kind);
    }
  }

  snapshot() {
    const now = performance.now();
    const reports = [];
    for (const seat of this.seats.values()) {
      if (seat.sample && now - seat.lastReport < 30000)
        reports.push({ seat: seat.number, age: Math.floor((now - seat.lastReport) / 1000), ...seat.sample });
    }
    return { reports, events: this.events, drops: this.drops, recoveries: this.recoveries, errors: this.errors };
  }
}
