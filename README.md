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
| H / J / U | Toggle low beams / high beams / front fog lights independently |
| I / O / P | Left indicator / hazards / right indicator. Indicators cancel when steering returns to centre after a turn. Press again to cancel manually. |
| K | Quick car selector |
| R | Reset the vehicle |
| V | Drone mode |

While driving, press **K** or tap **D-pad down** to compare cars. Use up/down to browse, Enter or A/Cross to drive, and Escape or B/Circle to cancel. Holding D-pad down still resets the car.

In **Coche**, search by make or model. Filtering keeps your current selection. Press Escape to clear the search, then again to close the garage.

## Public vehicle catalog

Arraona accepts noncommercial licenses for its noncommercial website. Use the original listing for the file's author and license; a separate ownership statement for every part is not required. Check that the license covers adaptation and redistribution in a web game, respect any separate third-party terms and record the author, source link, license version and changes in the car credits.

For [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), credit the creator, link the license, identify the changes and distribute the adapted model under the same license without additional restrictions. Review these assets before monetizing the site or reusing them in a commercial build.

## Existing websites deployment

Run `bun run deploy` from the checkout with the two authorized Toyota mods and the `websites` SSH alias. Requires Bash, rsync, shasum and curl. It checks and builds the client, stages and verifies the bundles and both Toyota models, then publishes them on the existing Nginx installation. It leaves the city server, world, database and shared static models alone. The previous page stays in the printed release directory.

The public garage is available at `https://arraona.luqueee.dev/?pista`. For direct access over SSH, run `bun run garage` and keep the tunnel open while using `http://127.0.0.1:4187/?pista`.

## Toyota Supra RZ (1997)

Select **Coche → Toyota Supra RZ (A80)**. The model and preview are adaptations of [1997 Toyota Supra RZ by OUTPISTON](https://sketchfab.com/3d-models/1997-toyota-supra-rz-d6ed1376d91e4fd3b8e6fc061065c44f), distributed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Changes include the driving rig, materials, instruments, cameras, shadows and distant geometry.

To rebuild the assets, put `source/1997 Toyota Supra RZ.glb` in `data/cache/supra/source.glb` and run `blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/blender/driving/japan/driving-toyota-supra-rz.py`.

## Local KN5 cars

In `mods/catalog.json`, set a local car's `model` to `/mods/<id>/car.kn5` instead of a GLB. Keep its size, chassis, thumbnail and credits in the catalog. Use the dev server or `bun run play`. The normal build excludes `mods/`; the deployment script separately publishes the catalog and the two authorized Toyota models. Only use files you have permission to use.

Edit `mods/<id>/engine.json` for a local car, `public/race-cars/<id>/engine.json` for a distributed car or `packages/vehicles/engines/<id>.json` for a built-in. Run `bun run engines` to validate and regenerate `cars.json`; never edit that output. For an older garage, move the non-engine entries to `catalog.json` and create one complete profile per car using the distributed examples. Power is in CV, torque in N·m before boost, speed in rpm, gauge pressure in bar and spool time in seconds. Intake relief is independent of exhaust combustion. The latter estimates unburnt fuel, oxygen and heat; catalyst and muffler losses can suppress a flame even when a pop is audible.

Set `"default": true` on one entry in `mods/catalog.json` to select it when there is no saved car or the saved mod is missing. A saved car takes precedence.

The browser reads unencrypted KN5 v5/v6 cars with embedded textures, four `WHEEL_RF/LF/RR/LR` hubs and `STEER_HR`. Skinned meshes are static. It does not load Assetto Corsa scripts, sound, physics or custom shaders.

Optional `car.kn5.json` alongside the model:

```json
{
  "lod": "distant.kn5",
  "shadow": "shadow.kn5",
  "eye": [0.31, 1.1, 0.15],
  "materials": {
    "BodyPaint": { "name": "paint" },
    "Window": { "name": "glass" },
    "DamageOnly": null
  }
}
```

LOD files are siblings of the main file. Positions are metres from the ground midway between axles, +X right, −Z forward. See `apps/web/src/entities/actors/vehicle/kn5/settings.ts` for the Zod schema. Reload after editing.

To animate a console shifter, set `shifter` in the sidecar with `meshes` (KN5 mesh names), `pivot` and `knob` (neutral positions), and `rigidAbove` (height above ground where the flexible boot ends). Set `dynamics.gearbox.selector` to `"automatic"` for an R/N/D selector instead of an H-pattern lever. Reverse opens the parking camera; its guides predict the rear bumper's path at the current steering angle on level ground.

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
| `bun run cars:performance` | Refresh simulated 0–100 km/h (one-foot rollout) and top speed in the garage after physics changes |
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
