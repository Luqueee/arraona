import type { CarDynamics } from "@arraona/shared";

type ExhaustSpec = CarDynamics["engine"]["exhaust"];

/** Signals sampled from the engine electronics, not requests to play an effect. */
export interface ExhaustSignals {
  rpm: number;
  redline: number;
  throttle: number;
  plate: number;
  boost: number;
  limiting: boolean;
  upshifting: boolean;
}

const STEP = 1 / 120;
const HEATING = 1 - Math.exp(-STEP / 2);
const COOLING = 1 - Math.exp(-STEP / 5);
const AIR_EXCHANGE = 1 - Math.exp(-STEP / 0.12);
const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** A small exhaust reservoir: fuel and oxygen burn only after the pipes have heated up. */
export class Backfire {
  readonly pops: number[] = [];
  /** Visible flame for the corresponding pop; zero means combustion stayed inside the exhaust. */
  readonly flames: number[] = [];
  private elapsed = 0;
  private heat = 0;
  private fuel = 0;
  private oxygen = 0;
  private cooldown = 0;

  constructor(private readonly spec: ExhaustSpec) {}

  quiet() {
    this.elapsed = this.heat = this.fuel = this.oxygen = this.cooldown = 0;
    this.pops.length = this.flames.length = 0;
  }

  update(dt: number, signals: ExhaustSignals) {
    this.elapsed += dt;
    while (this.elapsed >= STEP) {
      this.elapsed -= STEP;
      this.step(signals);
    }
  }

  private step({ rpm, redline, throttle, plate, boost, limiting, upshifting }: ExhaustSignals) {
    const { spec } = this;
    const speed = clamp(rpm / redline);
    const cut = limiting ? spec.limiter : upshifting ? spec.shift : null;
    const load = clamp(plate * (0.65 + 0.35 * clamp(boost)));
    const heatTarget = clamp(speed * (0.2 + 0.8 * load) + spec.antilag * (1 - plate) * speed);
    this.heat += (heatTarget - this.heat) * (heatTarget > this.heat ? HEATING : COOLING);

    // Closed throttle and misfires admit oxygen; normal combustion consumes it.
    const air = clamp((1 - plate) * speed + (cut === "ignition" ? throttle * speed : 0));
    this.oxygen += (air - this.oxygen) * AIR_EXCHANGE;

    // A fuel cut adds no fuel. Ignition cuts pass the commanded mixture into the exhaust.
    const injection =
      cut === "fuel"
        ? 0
        : cut === "ignition"
          ? throttle * speed * 1.8
          : speed * (load * (0.025 + 0.12 * spec.retard) + (1 - plate) * (spec.overrunFuel + spec.antilag * throttle));
    this.fuel = Math.max(0, this.fuel + injection * STEP - this.fuel * STEP * (0.7 + speed));
    this.cooldown = Math.max(0, this.cooldown - STEP);

    const mixture = Math.min(this.fuel, this.oxygen * 0.32);
    const ignition = clamp((this.heat - 0.18) / 0.42);
    if (this.cooldown > 0 || mixture * ignition < 0.025) return;

    const burned = mixture * ignition;
    this.fuel -= burned;
    this.oxygen = Math.max(0, this.oxygen - burned * 2);
    this.cooldown = 0.055 + 0.09 * (1 - speed);
    const energy = clamp(burned * 7);
    const transmitted = energy * (1 - 0.65 * spec.catalyst) * (1 - 0.8 * spec.muffler);
    if (transmitted < 0.01) return;
    this.pops.push(transmitted);
    // Flame requires hot, energetic combustion surviving the exhaust hardware.
    const escaping = energy * this.heat * (1 - spec.catalyst) * (1 - 0.7 * spec.muffler);
    this.flames.push(clamp((escaping - 0.12) / 0.88));
  }
}
