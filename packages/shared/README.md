# @arraona/shared

Defines the data formats and coordinate conventions used across Arraona.

Use `cellAt` and `cellCentre` to convert between map coordinates and cells. `CARS` and `CarId` identify vehicles across domains.

When changing a map format, update the [generator](../../tools/world/) and its readers together. Keep network validation in [protocol](../protocol/README.md).

[Public API](./src/index.ts) · Import from `@arraona/shared`, not from internal files.

## Source layout

- [data](./src/data/): `contracts`.
- [runtime](./src/runtime/): `mode`, `state`, `performance-metrics`.

## Tests

Run `bun run test` inside `packages/shared`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/shared` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
