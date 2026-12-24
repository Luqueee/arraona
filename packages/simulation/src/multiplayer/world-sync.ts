import { outgoing, validated, type Input, type Output, type Publish } from "@arraona/protocol";

const listeners = new Map<string, Set<(data: unknown) => void>>();
let publish: Publish<Input> | undefined;
let offset = 0;

export const worldClock = () => performance.now() + offset;
export const worldConnected = () => publish !== undefined;
export function sendEvent<K extends keyof Input>(topic: K, data: Input[K]) {
  publish?.(topic, data);
}
export function listen<K extends keyof Output>(topic: K, callback: (data: Output[K]) => void) {
  const listener = validated<Output[K]>(outgoing[topic], callback);
  let group = listeners.get(topic);
  if (!group) listeners.set(topic, (group = new Set()));
  group.add(listener);
  return () => {
    group.delete(listener);
  };
}
export function receive(topic: string, data: unknown) {
  listeners.get(topic)?.forEach((listener) => listener(data));
}
export function bindWorld(send?: typeof publish, time?: number) {
  publish = send;
  offset = time === undefined ? 0 : time - performance.now();
}
