import { useEffect, useState } from "react";

const minute = 60_000;

// React Router includes the content-addressed route manifest in the SPA bootstrap.
function manifest(html: string) {
  return html.match(/import "(\/assets\/manifest-[\w-]+\.js)"/)?.[1];
}

function watchRelease(notify: (version: string | null) => void) {
  const router = "__reactRouterManifest" in window ? window.__reactRouterManifest : null;
  const current = router && typeof router === "object" && "url" in router ? router.url : null;
  if (typeof current !== "string") return;
  const path = new URL(current, location.href).pathname;
  const controller = new AbortController();
  const { signal } = controller;
  let checking = false;
  const check = async () => {
    if (checking || document.hidden) return;
    checking = true;
    try {
      const response = await fetch("/index.html", {
        cache: "no-cache",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if (!response.ok) return;
      const next = manifest(await response.text());
      if (next && !signal.aborted) notify(next === path ? null : next);
    } catch {
      // An offline player can keep driving. Retry on the next visible interval.
    } finally {
      checking = false;
    }
  };
  const timer = window.setInterval(check, minute);
  document.addEventListener("visibilitychange", check, { signal });
  return () => {
    controller.abort();
    window.clearInterval(timer);
  };
}

export function useUpdateNotice(playing: boolean) {
  const [available, setAvailable] = useState<string | null>(null);
  const [later, setLater] = useState<string | null>(null);
  useEffect(() => {
    if (import.meta.env.PROD) return watchRelease(setAvailable);
  }, []);
  useEffect(() => {
    if (!later) return;
    const timer = window.setTimeout(() => setLater(null), 15 * minute);
    return () => window.clearTimeout(timer);
  }, [later]);
  if (!available || later === available) return null;
  if (playing && document.pointerLockElement) {
    return (
      <p
        role="status"
        className="pointer-events-none absolute top-4 left-1/2 z-20 m-0 -translate-x-1/2 rounded-xl bg-slate-950/90 px-4 py-2 text-sm text-white"
      >
        Nueva versión disponible · Esc para ver opciones
      </p>
    );
  }
  return (
    <aside
      aria-label="Actualización del juego"
      className="pointer-events-auto absolute top-4 left-1/2 z-[100] w-max max-w-[94vw] -translate-x-1/2 rounded-2xl border border-white/15 bg-slate-950/95 px-4 py-3 text-sm text-white shadow-xl [&_button]:pointer-events-auto [&_button]:border-0"
    >
      <p role="status" className="mt-0 mb-2 font-semibold">
        Nueva versión disponible
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          className="cursor-pointer rounded-lg bg-emerald-300 px-3 py-2 font-semibold text-slate-950 hover:bg-emerald-200"
          onClick={() => location.reload()}
        >
          Actualizar ahora
        </button>
        <button
          type="button"
          className="cursor-pointer rounded-lg bg-slate-700 px-3 py-2 text-white hover:bg-slate-600"
          onClick={() => setLater(available)}
        >
          Más tarde
        </button>
      </div>
    </aside>
  );
}
