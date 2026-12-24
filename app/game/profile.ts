const enabled = typeof window !== "undefined" && new URLSearchParams(location.search).has("perfil");

function metric() {
  return { samples: 0, totalMs: 0, peakMs: 0 };
}

export const profile = enabled
  ? {
      simulation: metric(),
      traffic: metric(),
      pedestrians: metric(),
      renderSubmission: metric(),
      groundReady: metric(),
      visualsReady: metric(),
    }
  : null;

export function record(counter: ReturnType<typeof metric>, start: number) {
  const elapsed = performance.now() - start;
  counter.samples++;
  counter.totalMs += elapsed;
  counter.peakMs = Math.max(counter.peakMs, elapsed);
}
