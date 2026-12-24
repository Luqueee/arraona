/** Work that pauses every few milliseconds at most. Values it yields on the way are partial results. */
export type Steps<Result, Partial = void> = Generator<Partial, Result, void>;

const BUDGET_MS = 10;

export function nextTask(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve);
  return promise;
}

export function nextFrame(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  requestAnimationFrame(() => resolve());
  return promise;
}

/** Runs the steps in slices of BUDGET_MS, handing control back in between. Rejects when aborted. */
export async function runSliced<Result, Partial>(
  steps: Steps<Result, Partial>,
  pause: () => Promise<void>,
  signal?: AbortSignal,
  onPartial?: (partial: Partial) => void | Promise<void>,
): Promise<Result> {
  let until = performance.now() + BUDGET_MS;
  for (;;) {
    signal?.throwIfAborted();
    const step = steps.next();
    if (step.done) return step.value;
    if (onPartial) await onPartial(step.value);
    if (performance.now() < until) continue;
    await pause();
    until = performance.now() + BUDGET_MS;
  }
}
