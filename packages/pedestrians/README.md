# @arraona/pedestrians

Models movement on foot and physical reactions to vehicle impacts.

`Walker` handles walking controls. `Fall` models the response of a `Bystander` to an impact.

Keep character meshes and animation in the [web client](../../apps/web/src/entities/actors/character/).

[Public API](./src/index.ts) · Import from `@arraona/pedestrians`, not from internal files.

## Source layout

- [movement](./src/movement/): `walker`.
- [impacts](./src/impacts/): `pedestrian-impact`.

## Tests

Run `bun run test` inside `packages/pedestrians`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/pedestrians` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
