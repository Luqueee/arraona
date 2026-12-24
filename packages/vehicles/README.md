# @arraona/vehicles

Defines how each car delivers power and grips the road.

Start with `specOf` for model parameters, `Drivetrain` for power delivery and `Tyre` for grip.

Keep Rapier bodies in [physics](../physics/README.md) and visible meshes in the [web client](../../apps/web/src/entities/actors/vehicle/).

[Public API](./src/index.ts) · Import from `@arraona/vehicles`, not from internal files.

## Source layout

- [specifications](./src/specifications/): `car-specs`.
- [handling](./src/handling/): `assists`, `tyre`.
- [powertrain](./src/powertrain/): `drivetrain`, `gear-hand`, `backfire`.

## Tests

Run `bun run test` inside `packages/vehicles`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/vehicles` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
