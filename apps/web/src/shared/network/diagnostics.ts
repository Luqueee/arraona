import type { Room } from "@colyseus/sdk";

import { telemetry } from "@arraona/protocol";

// Optional shared measurements use their own probe, independent of HUD rates.
class Diagnostics {
  private connection?: Room;
  private profileStamp = -1;
  private profilePing: number | null = null;
  private lastIncident = -Infinity;

  probeProfile() {
    this.profilePing = null;
    this.profileStamp = performance.now();
    this.connection?.send("probe", this.profileStamp);
  }

  share(payload: { kind: string; [key: string]: unknown }) {
    if (!this.connection) return;
    const profile = payload.kind === "profile";
    const now = performance.now();
    if (!profile && now - this.lastIncident < 500) return;
    const report = telemetry.safeParse(profile ? { ...payload, ping: this.profilePing } : payload);
    if (!report.success) return;
    if (!profile) this.lastIncident = now;
    this.connection.send("telemetry", report.data);
  }
  private since = 0;
  private sent = -1;
  private ping = -1;
  private jitter = 0;
  private tick = 0;
  private cost = 0;
  incoming = 0;
  movements = 0;
  corrections = 0;

  connect(room?: Room) {
    this.connection = room;
    this.profileStamp = -1;
    this.profilePing = null;
    this.sent = this.ping = -1;
    this.jitter = 0;
    this.resetWindow(performance.now());
  }

  private resetWindow(now: number) {
    this.since = now;
    this.incoming = this.movements = this.corrections = 0;
  }

  reply(stamp: number, interval: number, cost: number) {
    if (stamp === this.profileStamp) {
      this.profilePing = performance.now() - stamp;
      this.profileStamp = -1;
    }
    if (stamp !== this.sent) return;
    const ping = performance.now() - stamp;
    if (this.ping >= 0) this.jitter += (Math.abs(ping - this.ping) - this.jitter) / 4;
    this.ping = ping;
    this.tick = interval;
    this.cost = cost;
    this.sent = -1;
  }

  sample() {
    if (!this.connection) return "";
    const now = performance.now();
    const seconds = (now - this.since) / 1000;
    if (this.sent !== -1 || seconds > 3) this.ping = -1;
    this.sent = now;
    this.connection.send("probe", now);
    const rates = `↓ ${Math.round(this.incoming / seconds)} mensajes/s · ↑ ${Math.round(this.movements / seconds)} poses/s · ${this.corrections} correcciones`;
    this.resetWindow(now);
    if (this.ping < 0) return `Midiendo red…\n${rates}`;
    return `Ping ${Math.round(this.ping)} ms · Jitter ${Math.round(this.jitter)} ms\n${rates}\nServidor ${(1000 / this.tick).toFixed(1)} Hz · ${this.cost.toFixed(2)} ms/tick`;
  }
}

export const diagnostics = new Diagnostics();
