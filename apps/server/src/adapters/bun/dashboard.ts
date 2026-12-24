import { timingSafeEqual } from "node:crypto";
import type { BunWebSockets } from "@colyseus/bun-websockets";
import type { Observatory } from "../../application/observatory";

const metric = (value: number | null) => (value === null ? "—" : Math.round(value * 10) / 10);
const labels = {
  error: "Error JS",
  unhandledrejection: "Promesa rechazada",
  webglcontextlost: "WebGL perdido",
  webglcontextrestored: "WebGL recuperado",
  drop: "Conexión perdida",
  reconnect: "Reconectado",
  leave: "Salida",
};

function dashboard(data: ReturnType<Observatory["snapshot"]>, online: number) {
  const cards = [
    ["En línea", online],
    ["Memoria del servidor · MiB", Math.round(process.memoryUsage().rss / 1048576)],
    ["Cortes de red", data.drops],
    ["Reconexiones", data.recoveries],
    ["Errores registrados", data.errors],
  ];
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="5"><title>Arraona · Diagnóstico</title><style>
body{background:#101820;color:#ebf3fa;font:15px system-ui;margin:auto;max-width:1080px;padding:4vw}h1{font-size:26px}p,th,small{color:#aec0cf}section{display:flex;flex-wrap:wrap;gap:12px}article,div{background:#1b2835;border-radius:12px;padding:16px;overflow:auto}article{flex:1;min-width:120px}b{display:block;color:#70e3c2;font-size:26px}table{width:100%;text-align:left;border-collapse:collapse;white-space:nowrap}td,th{padding:10px;border-bottom:1px solid #354450}h2{font-size:18px;margin-top:30px}</style>
<h1>Arraona · Sabadell</h1><p>Datos desde el arranque · Actualización cada 5 s</p>
<section>${cards.map(([label, value]) => `<article><small>${label}</small><b>${value}</b></article>`).join("")}</section>
<h2>Rendimiento compartido</h2><div><table><thead><tr><th>Sesión</th><th>FPS med.</th><th>Fotograma p95 · ms</th><th>GPU p95 · ms</th><th>Ping · ms</th><th>Heap JS · MiB</th><th>Hace</th></tr></thead><tbody>${data.reports.map((r) => `<tr><td>#${r.seat}</td><td>${metric(r.fps)}</td><td>${metric(r.p95)}</td><td>${metric(r.gpuP95)}</td><td>${metric(r.ping)}</td><td>${metric(r.heapMiB)}</td><td>${r.age} s</td></tr>`).join("")}</tbody></table>${data.reports.length ? "" : "<p>Sin muestras en los últimos 30 s.</p>"}</div>
<h2>Últimos eventos · UTC</h2><div>${data.events.map((e) => `<p>${new Date(e.at).toISOString().slice(11, 19)} · #${e.seat} · ${labels[e.kind]}</p>`).join("") || "Sin eventos"}</div></html>`;
}

export function installDashboard(transport: BunWebSockets, monitor: Observatory, online: () => number) {
  const secret = process.env.ARRAONA_ADMIN_PASSWORD;
  if (!secret || secret.length < 24) return;
  const expected = Buffer.from(`Basic ${Buffer.from(`admin:${secret}`).toString("base64")}`);
  transport.getExpressApp().get("/admin/telemetry", (request, response) => {
    response.set("Cache-Control", "no-store");
    response.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    const auth = Buffer.from(request.headers.authorization ?? "");
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      response.set("WWW-Authenticate", 'Basic realm="Arraona"').status(401).end();
      return;
    }
    response.type("html").send(dashboard(monitor.snapshot(), online()));
  });
}
