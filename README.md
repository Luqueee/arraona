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

To **regenerate** the map, see the [world generator](tools/world.ts). This is not part of installation: it requires geographic data and can take a long time. `bun run world` rebuilds the map and replaces the local copy after validation. To separate generation from publication:

```sh
bun tools/world.ts --draft    # Generate a draft in data/cache/world/
bun tools/world.ts --publish  # Validate and publish the draft to public/world/
```

## Run a production build locally

```sh
bun run build
bun tools/play.ts build/client 5330
```

Open `http://localhost:5330/`. If the build lacks `world/cells.json`, the server redirects to the test track. Run `bun run build` again if you added the map after building.

## Development

The client uses React Router, React Three Fiber and Three.js. Rapier runs the physics simulation in WebAssembly. See [app/game](app/game) for game logic, [app/ui](app/ui) for the interface and [tools](tools) for map generation, the server and screenshot tools.

| Command | Purpose |
| --- | --- |
| `bun run typecheck` | Generate route types and check TypeScript |
| `bun test ./tests/world/stream.test.ts` | Run only the cell streaming tests |
| `bun run test` | Run the test suite |
| `bun run test:driving` | Evaluate vehicle dynamics, not frame rate |
| `bun run test:models` | Check vehicle models |

To profile a session, open `/?pista&perfil` or `/?perfil`. Once in the game, inspect `window.__arraona.state().profile` in the browser console. `renderSubmission` measures CPU time spent submitting rendering commands, not GPU execution time.

Before contributing, read [AGENTS.md](AGENTS.md) and the [OpenSpec configuration](openspec/config.yaml).
