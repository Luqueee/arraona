const listeners = new Set<(now: number) => void>();
let request = 0;

function tick(now: number) {
  // Nothing moves behind another window; `start` picks up again when the focus returns.
  request = document.hasFocus() ? requestAnimationFrame(tick) : 0;
  for (const listener of listeners) listener(now);
}

function start() {
  if (request === 0) request = requestAnimationFrame(tick);
}

function stop() {
  cancelAnimationFrame(request);
  request = 0;
}

/** Runs `listener` on the interface's single requestAnimationFrame loop until the returned function is called. */
export function onFrame(listener: (now: number) => void): () => void {
  if (listeners.size === 0) {
    start();
    window.addEventListener("focus", start);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop();
    window.removeEventListener("focus", start);
  };
}
