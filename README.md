# Arraona

Arraona is a browser-based driving game set in Sabadell. Explore the city by car or on foot, or practice on the test track without loading the city map.

## Quick start

Install [Bun](https://bun.sh/) and use a browser that supports WebGL 2. From the repository root, run:

```sh
bun install --frozen-lockfile
bun run dev
```

Append `?pista` to the URL printed by Vite, for example `http://localhost:5173/?pista`. Select **Conducir** to start driving. The test track works without the city data.

| Key | Action |
| --- | --- |
| WASD or arrow keys | Drive or walk |
| Space | Handbrake or jump |
| E or F | Interact, enter or exit the car |
| C / B | Switch camera / look back |
| H | Toggle headlights |
| R | Reset the vehicle |
| V | Drone mode |

## Explore the city

Git does not track `public/world/`. To play at `/` without `?pista`, place a complete copy of the generated world there, including `cells.json`, `events.json` and the corresponding cells. Each worktree needs its own local data.

To **regenerate** the map, see the [world generator](tools/world/build.ts). This is not part of installation: it requires geographic data and can take a long time. `bun run world` rebuilds the map and replaces the local copy after validation. To separate generation from publication:

```sh
bun tools/world/build.ts --draft    # Generate a draft in data/cache/world/
bun tools/world/build.ts --publish  # Validate and publish the draft to public/world/
```

## Run a production build locally

```sh
bun run build
bun apps/server/src/play.ts apps/web/build/client 5330
```

Open `http://localhost:5330/`. If the build lacks `world/cells.json`, the server redirects to the test track. Run `bun run build` again if you added the map after building.

## Development

The client uses React Router, React Three Fiber and Three.js. Rapier runs the physics simulation in WebAssembly. See [engine](packages/engine) for rendering primitives, [simulation](packages/simulation) for fixed-step simulation, [tools](tools) for map generation and screenshots, and [server](apps/server) for multiplayer.

The [web client](apps/web/src) uses Feature-Sliced Design. Imports flow from `app` (routes, frame driver and React Three Fiber adapters) through `pages`, `widgets`, `features`, `entities` and `shared`. Import other slices through their named `index.ts` exports. Keep siblings independent inside each of the four middle layers. The play route injects the lazy canvas into the page; UI slices never start a second render loop.

| Command | Purpose |
| --- | --- |
| `bun run typecheck` | Generate route types and check TypeScript |
| `bun test ./tests/world/stream.test.ts` | Run only the cell streaming tests |
| `bun run test` | Run package and integration tests through Turbo |
| `bunx turbo run test --filter=@arraona/navigation` | Run one package from the root |
| `bun run test:integration` | Run application and cross-domain tests in `tests/` |
| `bun run test:driving` | Evaluate vehicle dynamics, not frame rate |
| `bun run test:models` | Check vehicle models |

To profile a session, open `/?pista&perfil` or `/?perfil`. Once in the game, inspect `window.__arraona.state().profile` in the browser console. `renderSubmission` measures CPU time spent submitting rendering commands, not GPU execution time.

Before contributing, read [AGENTS.md](AGENTS.md) and the [OpenSpec configuration](openspec/config.yaml).

## Architecture checks

- `bun run architecture:graph` shows allowed dependencies. `bun run architecture:check` checks boundaries and kebab-case paths.
- `bun run api:check` compares public type and value names with the reviewed inventory in `tools/quality/public-api.json`; it does not compare signatures.
- `bun run scaffold:module --name telemetry --package simulation --owner gameplay --purpose 'Collect frame timings' --depends none` prints a proposal. For a new package use `bun run scaffold:package` without `--package`. Neither edits the registry.
- `bun run check` includes type checks, architecture, public names, lint and formatting. Folder budgets are 8 files, 6 subdirectories, 10 entries and 4 levels. Oxlint budgets are 250 nonblank lines per file, 50 per function, complexity 10, depth 3 and 4 parameters. Existing excesses are recorded by folder or file and rule in `tools/quality/`; reduce allowances as code is simplified.

### Multiplayer server

For a short GC trace, use `BUN_JSC_logGC=true bun apps/server/src/stress/server.ts 5 public` for the server or `ARRAONA_CLIENT_GC=true bun run stress 5 public` for the SDK clients. JavaScriptCore writes collection timings to stderr; tracing adds overhead. Compare server timer lag, SDK timer lag and decode time separately. An interval between snapshots is not a GC pause.

`apps/server/src/global.ts` composes the single city room. Colyseus owns transport and reconnection; the city use case owns player lifecycle, proximity and publishing. Domain rules do not open sockets or access storage. SQLite, the damage log and Rapier implement ports injected once per room. The standalone track uses the Bun socket adapter.

Run `bun run stress 10 public` with a generated city to exercise a full room on localhost:2568 for 10 seconds (3–1800). Use `bun run stress 1800 public` for a 30-minute soak. The SDK clients run in a separate process. After a 1.5 s warm-up they queue outgoing positions for 0/50/100/200 ms, batch one in five connections into bursts and interrupt one in ten sessions. This models application delays, not packet loss. Minute reports show server RSS, heap, cumulative CPU, timer lag and client cadence. The test requires session recovery, nearby cars and global markers and rejects unexpected drops. Use `bun apps/server/src/load.ts 10 public 50` for the legacy same-street and spread scenarios.
