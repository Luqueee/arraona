# @arraona/simulation

Coordinates the fixed-step simulation for driving, walking and flight.

`Simulation` advances gameplay using `STEP`. `prepareCellPhysics` prepares collision data for a map cell, and `gateCrossing` checks progress through race gates.

Keep the step independent of rendering frequency. Vehicle contact and surface handling belong in [physics](../physics/README.md).

[Public API](./src/index.ts) · Import from `@arraona/simulation`, not from internal files.

## Source layout

- [runtime](./src/runtime/): `simulation`, `flight`.
- [collisions](./src/collisions/): `contacts`, `hits`, `parked-bodies`, `static-world`, `traffic-bodies`, `cell-physics`, `spawn`.
- [events](./src/events/): `event-runner`, `records`.
- [damage](./src/damage/): `damage-kinds`, `restore`, `street-damage`.
- [multiplayer](./src/multiplayer/): `damage-sync`, `world-sync`.
- [scenarios](./src/scenarios/): `test-track`.

## Tests

Run `bun run test` inside `packages/simulation`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/simulation` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
