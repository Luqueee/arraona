# @arraona/world

Provides spatial queries and map geometry shared by the generator and runtime.

Use `StreetIndex` for street queries, `passagePlan` for building passages and `packRing` with `eachPoint` for map outlines.

Generate city data in [tools/world](../../tools/world/). Load and render it in the [web client](../../apps/web/src/app/world/).

[Public API](./src/index.ts) · Import from `@arraona/world`, not from internal files.

## Source layout

- [geometry](./src/geometry/): `street-cuts`, `passages`.
- [map](./src/map/): `map-file`, `street-index`.
- [scheduling](./src/scheduling/): `slices`.

## Tests

Run `bun run test` inside `packages/world`, or use these commands from the repository root:

- `bunx turbo run test --filter=@arraona/world` — this package only.
- `bun run test:integration` — application and cross-domain tests.
- `bun run test` — all packages and integration tests.
