let channel: MessageChannel | undefined;
const waiting: (() => void)[] = [];

/** Ends the current task so the browser can draw a frame. Unlike setTimeout it is not clamped to 4 ms. */
export const pause = () =>
  new Promise<void>((resolve) => {
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => waiting.shift()?.();
    }
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });
