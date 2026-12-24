import type { Input, Output, Publish } from "../../app/game/multiplayer/cityProtocol";

export type Send = Publish<Output>;
export interface WorldHub {
  on<K extends keyof Input>(topic: K, handle: (sender: string, data: Input[K]) => void): void;
  broadcast: Send;
  nearby<K extends keyof Output>(topic: K, data: Output[K], x: number, z: number): void;
  join(handle: (send: Send) => void): void;
  near(sender: string, x: number, z: number, radius: number): boolean;
}
