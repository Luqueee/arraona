// Serves a finished build: bun apps/server/src/play.ts [folder] [port]. The player's own is releases/current on 5320.
import { consola } from "consola";
import { ROOM } from "@arraona/protocol";
import { prepareTrack, sockets } from "./adapters/bun/track";
const [ROOT = "releases/current", PORT = "5320"] = process.argv.slice(2);

if (await Bun.file(`${ROOT}/world/cells.json`).exists()) {
  const { serveCity } = await import("./global");
  await serveCity(ROOT);
}

const server = Bun.serve({
  port: Number(PORT),
  hostname: "localhost",
  websocket: sockets,
  async fetch(request, host) {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    // A source checkout can run the track before the city has been generated.
    if (path === "/" && !url.searchParams.has("pista") && !(await Bun.file(`${ROOT}/world/cells.json`).exists())) {
      url.searchParams.set("pista", "");
      return new Response(null, { status: 307, headers: { Location: url.pathname + url.search } });
    }
    if (path.startsWith("/race/")) {
      const room = path.slice(6);
      if (
        !ROOM.test(room) ||
        request.headers.get("origin") !== url.origin ||
        request.headers.get("upgrade") !== "websocket"
      )
        return new Response("Invalid room or origin", { status: 403 });
      await prepareTrack(ROOT);
      if (host.upgrade(request, { data: { room, lane: 0, received: 0, reset: false } })) return;
      return new Response("Upgrade failed", { status: 400 });
    }
    // Cars added on this machine live outside the build, which can therefore be published as it is.
    if (path.startsWith("/mods/")) {
      const mod = Bun.file(`.${path}`);
      return (await mod.exists()) ? new Response(mod) : new Response("Not found", { status: 404 });
    }
    const file = Bun.file(`${ROOT}${path}`);
    // Hashed bundles never change; everything else is checked on every visit so a new release shows up at once.
    const cache = path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
    if (!path.endsWith("/") && (await file.exists()))
      return new Response(file, { headers: { "Cache-Control": cache } });
    if (path.includes(".")) return new Response("Not found", { status: 404 });
    return new Response(Bun.file(`${ROOT}/index.html`), { headers: { "Cache-Control": "no-cache" } });
  },
});
consola.withTag("http").success(`Arraona listening on ${server.url} · ${ROOT}`);
