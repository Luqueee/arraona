# @arraona/physics

Connects vehicles to Rapier and the road surface.

`Vehicle` applies driving controls. `createCarBody` builds the rigid body, and `SurfaceMap` supplies ground information.

Tune engine and tyre behaviour in [vehicles](../vehicles/README.md). Change the simulation clock in [simulation](../simulation/README.md).

[Public API](./src/index.ts) · Import from `@arraona/physics`, not from internal files.

## Source layout

- [bodies](./src/bodies/): `car-body`, `colliders`.
- [driving](./src/driving/): `vehicle`.
- [surfaces](./src/surfaces/): `surface-map`, `wading`.

## Tests

Run `bun run test` inside `packages/physics`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/physics` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
