import { createReadStream, existsSync } from "node:fs";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

/** Serves cars added on this machine, as apps/server/src/play.ts does. They stay out of every build. */
const mods: Plugin = {
  name: "mods",
  configureServer(server) {
    server.middlewares.use("/mods", (request, response) => {
      const file = `../../mods${decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname)}`;
      if (!existsSync(file) || file.endsWith("/")) {
        response.statusCode = 404;
        response.end();
        return;
      }
      if (file.endsWith(".json")) response.setHeader("Content-Type", "application/json");
      createReadStream(file).pipe(response);
    });
  },
};

export default defineConfig({
  publicDir: "../../public",
  envDir: "../..",
  build: { copyPublicDir: !process.env.ARRAONA_CAR_CAPTURE },
  plugins: [mods, tailwindcss(), reactRouter()],
  resolve: { tsconfigPaths: true },
  // One three instance: postprocessing, n8ao and fiber must share the patched ShaderChunk.
  optimizeDeps: { include: ["three", "@react-three/fiber", "postprocessing", "n8ao"] },
  server: { watch: { ignored: ["**/data/**", "**/sandbox/**", "**/screenshots/**", "**/releases/**", "**/mods/**"] } },
});
