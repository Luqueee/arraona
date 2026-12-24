import type { StreetDamage } from "@arraona/simulation";
export interface DamageLog {
  read(): Iterable<StreetDamage>;
  append(item: StreetDamage): void;
}
